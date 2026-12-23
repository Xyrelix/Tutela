import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../db/client';
import { evaluateApproval, Verdict } from '../decision-engine/rules';
import { reasonAboutApproval } from '../decision-engine/llmReasoning';
import { getSpenderInfo } from '../decision-engine/spenderInfo';
import { dispatchAlert } from '../actions/alerts';
import { asyncHandler } from '../lib/asyncHandler';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      rawBody?: string;
    }
  }
}

const router = Router();

// Matches the GraphQL query configured on each Alchemy Custom Webhook (skip_empty_messages on).
// $tutela_owners holds the monitored wallets as topics (see watchedOwners.ts), so Alchemy only
// delivers approvals made by those wallets:
//   query ($tutela_owners: [Bytes32!]!) { block { logs(filter: { addresses: [], topics: [
//     ["0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925"], $tutela_owners] }) {
//     topics data account { address } transaction { hash from { address } } } } }
interface AlchemyGraphqlLog {
  topics: string[];
  data: string;
  account: { address: string };
  transaction: { hash: string; from: { address: string } };
}

interface AlchemyGraphqlWebhookPayload {
  webhookId: string;
  event?: {
    data?: {
      block?: {
        logs?: AlchemyGraphqlLog[];
      };
    };
  };
}

// Alchemy issues a separate signing key per webhook, so ALCHEMY_WEBHOOK_SIGNING_KEY
// can hold several comma-separated keys (one per network's webhook).
function verifySignature(req: Request): boolean {
  const signature = req.header('x-alchemy-signature');
  const signingKeys = (process.env.ALCHEMY_WEBHOOK_SIGNING_KEY ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean);
  const body = req.rawBody;
  if (!signature || signingKeys.length === 0 || !body) {
    return false;
  }

  const signatureBuf = Buffer.from(signature);
  return signingKeys.some((signingKey) => {
    const expectedBuf = Buffer.from(crypto.createHmac('sha256', signingKey).update(body, 'utf8').digest('hex'));
    return expectedBuf.length === signatureBuf.length && crypto.timingSafeEqual(expectedBuf, signatureBuf);
  });
}

// Each Alchemy webhook covers one network. The network is set on the webhook URL
// as ?chain=<name>, so events can be matched to the right wallet record.
// Without it, events are treated as Sepolia (the original webhook).
// Only chains with a live Alchemy webhook: a wallet on any other chain would never get an alert.
// (Robinhood and Arc testnets were dropped on Dec 5 2026 to fit the free plan's 5 webhooks.)
export const SUPPORTED_CHAINS = ['ethereum', 'base', 'sepolia', 'base-sepolia', 'arc-mainnet'];

router.post(
  '/alchemy',
  asyncHandler(async (req: Request, res: Response) => {
    if (!verifySignature(req)) {
      console.warn('[webhook] rejected delivery: invalid or missing signature');
      res.status(401).json({ error: 'Invalid webhook signature' });
      return;
    }

    const chainParam = typeof req.query.chain === 'string' ? req.query.chain : 'sepolia';
    if (!SUPPORTED_CHAINS.includes(chainParam)) {
      console.warn(`[webhook] rejected delivery: unsupported chain ${chainParam}`);
      res.status(400).json({ error: `Unsupported chain: ${chainParam}` });
      return;
    }

    const payload = req.body as AlchemyGraphqlWebhookPayload;
    const logs = payload.event?.data?.block?.logs ?? [];

    // Acknowledge first: Alchemy pauses webhooks after repeated slow or failed
    // responses, and the LLM call plus cold starts can exceed its timeout.
    res.status(200).json({ received: true });
    processingQueue = processingQueue
      .then(() => processLogs(logs, chainParam))
      .catch((err) => console.error('[webhook] failed to process logs', err));
  })
);

// Batches run one at a time. Concurrent deliveries from a busy network exhausted
// the 9-connection Prisma pool, and queued queries timed out before they ran.
let processingQueue: Promise<void> = Promise.resolve();

export async function processLogs(logs: AlchemyGraphqlLog[], chain: string): Promise<void> {
  // ERC-20 Approval has exactly 3 topics (signature, owner, spender). ERC-721 shares the
  // signature but adds an indexed tokenId and empty data, which BigInt('0x') would throw on.
  const candidates = logs.filter((log) => (log.topics ?? []).length === 3 && log.transaction?.hash);
  if (candidates.length === 0) {
    return;
  }

  // Match on the approval's owner (topics[1]), not the transaction sender: a relayed
  // permit() is sent by the drainer, and a contract approving its own tokens inside the
  // user's transaction isn't the user's approval. One query per batch; logs for owners
  // we don't monitor never touch the database again.
  const ownerOf = (log: AlchemyGraphqlLog) => `0x${log.topics[1].slice(-40)}`.toLowerCase();
  const owners = [...new Set(candidates.map(ownerOf))];
  const wallets = await prisma.wallet.findMany({
    where: {
      chain,
      OR: owners.map((address) => ({ address: { equals: address, mode: 'insensitive' } })),
    },
    include: { user: true },
  });
  // Several accounts can monitor the same address; each gets its own scan and alert.
  const walletsByAddress = new Map<string, typeof wallets>();
  for (const wallet of wallets) {
    const key = wallet.address.toLowerCase();
    walletsByAddress.set(key, [...(walletsByAddress.get(key) ?? []), wallet]);
  }

  for (const log of candidates) {
    for (const wallet of walletsByAddress.get(ownerOf(log)) ?? []) {
      const topics = log.topics ?? [];

      const spender = `0x${topics[2].slice(-40)}`;
      const tokenAddress = log.account.address;
      const amount = BigInt(log.data ?? '0x0').toString();

      // A zero approval is a revoke, from Tutela or anywhere else: close the matching open approvals.
      if (amount === '0') {
        await prisma.approval.updateMany({
          where: {
            walletId: wallet.id,
            status: 'active',
            spender: { equals: spender, mode: 'insensitive' },
            tokenAddress: { equals: tokenAddress, mode: 'insensitive' },
          },
          data: { status: 'revoked', revokeTxHash: log.transaction.hash },
        });
      }

      const ruleResult = evaluateApproval({ spender, tokenAddress, amount });

      let verdict: Verdict = ruleResult.verdict;
      let riskScore = ruleResult.riskScore;
      let reasoning = ruleResult.reasons.join('; ');

      if (ruleResult.verdict === 'ambiguous') {
        // The AI explanation is a guardian-mode perk for now, on any plan.
        if (wallet.user.t3Did) {
          const llmVerdict = await reasonAboutApproval({
            spender,
            tokenAddress,
            amount,
            spenderInfo: await getSpenderInfo(spender, chain),
            ruleResult,
          });
          verdict = llmVerdict.verdict;
          riskScore = llmVerdict.riskScore;
          reasoning = llmVerdict.reasoning;
        } else {
          verdict = 'suspicious';
          riskScore = 60;
          reasoning =
            'Ambiguous case could not be auto-cleared by rules alone. Turn on guardian mode (/guardian in the Tutela bot) for an AI explanation of cases like this.';
        }
      }

      await prisma.scan.create({
        data: { walletId: wallet.id, txHash: log.transaction.hash, spender, riskScore, verdict, reasoning },
      });
      // Only monitored wallets get here, so this stays quiet on busy chains.
      console.log(
        `[webhook] ${chain} scan saved: ${verdict} (${riskScore}) wallet ${wallet.address} tx ${log.transaction.hash}`
      );

      if (verdict !== 'safe') {
        await prisma.approval.create({
          data: { walletId: wallet.id, spender, tokenAddress, amount },
        });

        const alert = await prisma.alert.create({
          data: {
            walletId: wallet.id,
            type: verdict === 'malicious' ? 'drainer_contract' : 'risky_approval',
            message: reasoning,
            spender,
          },
        });

        await dispatchAlert(alert.id);
      }
    }
  }
}

export default router;
