import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/client';
import { requireAuth } from '../auth/middleware';
import { requirePermission } from '../auth/rbac';
import { asyncHandler } from '../lib/asyncHandler';
import { isPro } from '../lib/plans';
import { buildRevokeTransaction, verifyRevokeTransaction } from './revoke';
import { generateTelegramLinkCode } from './telegramBot';

const router = Router();

router.use(requireAuth);

router.post(
  '/telegram/link-code',
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
    if (!user || !isPro(user.plan)) {
      res.status(403).json({ error: 'Telegram alerts require the Sentinel plan or above.' });
      return;
    }

    const result = await generateTelegramLinkCode(req.user!.sub);
    res.json(result);
  })
);

// Guardian mode is free on every plan: a code that opens the bot as /start guardian-<code>.
router.post(
  '/telegram/guardian-code',
  asyncHandler(async (req, res) => {
    res.json(await generateTelegramLinkCode(req.user!.sub));
  })
);

async function loadOwnedApproval(approvalId: string, userId: string) {
  const approval = await prisma.approval.findUnique({
    where: { id: approvalId },
    include: { wallet: true },
  });
  if (!approval || approval.wallet.userId !== userId) {
    return null;
  }
  return approval;
}

router.get(
  '/revoke/:approvalId',
  requirePermission('wallet:write'),
  asyncHandler(async (req, res) => {
    const approval = await loadOwnedApproval(req.params.approvalId, req.user!.sub);
    if (!approval) {
      res.status(404).json({ error: 'Approval not found' });
      return;
    }
    // A second tab would otherwise have the user pay gas to revoke it again.
    if (approval.status === 'revoked') {
      res.status(409).json({ error: 'This approval is already revoked. Refresh the page.' });
      return;
    }

    res.json(buildRevokeTransaction(approval.tokenAddress, approval.spender));
  })
);

const confirmSchema = z.object({ txHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/) });

router.post(
  '/revoke/:approvalId/confirm',
  requirePermission('wallet:write'),
  asyncHandler(async (req, res) => {
    const approval = await loadOwnedApproval(req.params.approvalId, req.user!.sub);
    if (!approval) {
      res.status(404).json({ error: 'Approval not found' });
      return;
    }

    const parsed = confirmSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }

    const problem = await verifyRevokeTransaction(parsed.data.txHash, approval);
    if (problem) {
      res.status(400).json({ error: problem });
      return;
    }

    const updated = await prisma.approval.update({
      where: { id: approval.id },
      data: { status: 'revoked', revokeTxHash: parsed.data.txHash },
    });

    res.json(updated);
  })
);

export default router;
