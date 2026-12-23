import crypto from 'crypto';
import express, { Request } from 'express';
import request from 'supertest';
import { MaxUint256 } from 'ethers';
import webhookRouter, { processLogs } from './webhook';
import { prisma } from '../db/client';
import { reasonAboutApproval } from '../decision-engine/llmReasoning';
import { getSpenderInfo } from '../decision-engine/spenderInfo';
import { dispatchAlert } from '../actions/alerts';

jest.mock('../db/client', () => ({
  prisma: {
    wallet: { findMany: jest.fn() },
    scan: { create: jest.fn() },
    approval: { create: jest.fn(), updateMany: jest.fn() },
    alert: { create: jest.fn() },
  },
}));
jest.mock('../decision-engine/llmReasoning', () => ({ reasonAboutApproval: jest.fn() }));
jest.mock('../decision-engine/spenderInfo', () => ({ getSpenderInfo: jest.fn() }));
jest.mock('../actions/alerts', () => ({ dispatchAlert: jest.fn() }));

const db = prisma as unknown as {
  wallet: { findMany: jest.Mock };
  scan: { create: jest.Mock };
  approval: { create: jest.Mock; updateMany: jest.Mock };
  alert: { create: jest.Mock };
};

const APPROVAL_TOPIC = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';
const WALLET = '0x1111111111111111111111111111111111111111';
const SPENDER = '0x2222222222222222222222222222222222222222';
const TOKEN = '0x3333333333333333333333333333333333333333';
const UNLIMITED = `0x${MaxUint256.toString(16)}`;

const topicFor = (address: string) => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`;

function approvalLog(owner: string, amount: string, sender = owner) {
  return {
    topics: [APPROVAL_TOPIC, topicFor(owner), topicFor(SPENDER)],
    data: amount,
    account: { address: TOKEN },
    transaction: { hash: '0xabc', from: { address: sender } },
  };
}

function monitoredWallet(plan: string, address = WALLET, t3Did: string | null = null) {
  return { id: 'wallet1', address, chain: 'sepolia', user: { plan, t3Did } };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  db.wallet.findMany.mockResolvedValue([]);
  db.alert.create.mockResolvedValue({ id: 'alert1' });
});

describe('POST /alchemy', () => {
  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as Request).rawBody = buf.toString('utf8');
      },
    })
  );
  app.use(webhookRouter);

  const body = JSON.stringify({ webhookId: 'wh', event: { data: { block: { logs: [approvalLog(WALLET, '0x1')] } } } });
  const sign = (key: string) => crypto.createHmac('sha256', key).update(body, 'utf8').digest('hex');
  const post = (path: string, key?: string) => {
    const req = request(app).post(path).set('content-type', 'application/json');
    return (key ? req.set('x-alchemy-signature', sign(key)) : req).send(body);
  };
  // Processing runs on a queue after the 200 is sent; with mocked I/O one tick drains it.
  const flushQueue = () => new Promise((resolve) => setImmediate(resolve));

  beforeAll(() => {
    process.env.ALCHEMY_WEBHOOK_SIGNING_KEY = 'key-sepolia, key-arc';
  });

  it('rejects a delivery with no signature', async () => {
    expect((await post('/alchemy')).status).toBe(401);
    await flushQueue();
    expect(db.wallet.findMany).not.toHaveBeenCalled();
  });

  it('rejects a delivery signed with an unknown key', async () => {
    expect((await post('/alchemy', 'not-a-real-key')).status).toBe(401);
  });

  it('rejects an unsupported chain even when the signature is valid', async () => {
    expect((await post('/alchemy?chain=polygon', 'key-sepolia')).status).toBe(400);
    // Testnets whose webhooks were removed are no longer accepted either.
    expect((await post('/alchemy?chain=arc-testnet', 'key-sepolia')).status).toBe(400);
  });

  it('accepts any configured key and matches wallets on the chain from the URL', async () => {
    expect((await post('/alchemy?chain=arc-mainnet', 'key-arc')).status).toBe(200);
    await flushQueue();
    expect(db.wallet.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ chain: 'arc-mainnet' }) })
    );
  });

  it.each(['ethereum', 'base'])('accepts mainnet %s deliveries as their own chain', async (chain) => {
    expect((await post(`/alchemy?chain=${chain}`, 'key-sepolia')).status).toBe(200);
    await flushQueue();
    expect(db.wallet.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ chain }) })
    );
  });

  it('defaults to sepolia when no chain is given', async () => {
    await post('/alchemy', 'key-sepolia');
    await flushQueue();
    expect(db.wallet.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ chain: 'sepolia' }) })
    );
  });
});

describe('processLogs', () => {
  it('skips logs that are not shaped like an Approval without touching the database', async () => {
    await processLogs([{ ...approvalLog(WALLET, '0x1'), topics: [APPROVAL_TOPIC] }], 'sepolia');
    expect(db.wallet.findMany).not.toHaveBeenCalled();
  });

  it('skips ERC-721 approvals (4 topics, empty data) instead of crashing the batch', async () => {
    db.wallet.findMany.mockResolvedValue([monitoredWallet('free')]);
    const nftApproval = { ...approvalLog(WALLET, '0x'), topics: [...approvalLog(WALLET, '0x').topics, topicFor(TOKEN)] };
    await processLogs([nftApproval, approvalLog(WALLET, '0x1')], 'sepolia');
    expect(db.scan.create).toHaveBeenCalledTimes(1);
  });

  it("catches a relayed permit: the drainer sends the transaction, the wallet's tokens are approved", async () => {
    const drainer = '0x4444444444444444444444444444444444444444';
    db.wallet.findMany.mockResolvedValue([monitoredWallet('free')]);
    await processLogs([approvalLog(WALLET, UNLIMITED, drainer)], 'sepolia');

    expect(db.wallet.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ OR: [{ address: { equals: WALLET, mode: 'insensitive' } }] }) })
    );
    expect(db.scan.create).toHaveBeenCalledWith({ data: expect.objectContaining({ walletId: 'wallet1' }) });
  });

  it("does not file a contract's own approval under the wallet that sent the transaction", async () => {
    const aggregator = '0x5555555555555555555555555555555555555555';
    db.wallet.findMany.mockResolvedValue([]);
    await processLogs([approvalLog(aggregator, UNLIMITED, WALLET)], 'sepolia');

    expect(db.wallet.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ OR: [{ address: { equals: aggregator, mode: 'insensitive' } }] }),
      })
    );
    expect(db.scan.create).not.toHaveBeenCalled();
  });

  it('ignores approvals from wallets nobody monitors', async () => {
    await processLogs([approvalLog(WALLET, UNLIMITED)], 'sepolia');
    expect(db.scan.create).not.toHaveBeenCalled();
  });

  it('records a bounded approval as safe with no alert', async () => {
    db.wallet.findMany.mockResolvedValue([monitoredWallet('free')]);
    await processLogs([approvalLog(WALLET, '0x3e8')], 'sepolia');

    expect(db.scan.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ walletId: 'wallet1', spender: SPENDER, verdict: 'safe', txHash: '0xabc' }),
    });
    expect(db.approval.create).not.toHaveBeenCalled();
    expect(dispatchAlert).not.toHaveBeenCalled();
  });

  it('matches a monitored wallet regardless of address casing', async () => {
    db.wallet.findMany.mockResolvedValue([monitoredWallet('free', '0xAbCdEf0000000000000000000000000000000001')]);
    await processLogs([approvalLog('0xabcdef0000000000000000000000000000000001', '0x1')], 'sepolia');
    expect(db.scan.create).toHaveBeenCalledTimes(1);
  });

  it('alerts every account that monitors the same wallet', async () => {
    db.wallet.findMany.mockResolvedValue([monitoredWallet('free'), { ...monitoredWallet('free'), id: 'wallet2' }]);
    await processLogs([approvalLog(WALLET, UNLIMITED)], 'sepolia');
    const alerted = db.alert.create.mock.calls.map(([{ data }]) => data.walletId);
    expect(alerted).toEqual(['wallet1', 'wallet2']);
  });

  it('flags an unlimited approval as suspicious without calling the AI for non-guardian users, even on paid plans', async () => {
    db.wallet.findMany.mockResolvedValue([monitoredWallet('sentinel')]);
    await processLogs([approvalLog(WALLET, UNLIMITED)], 'sepolia');

    expect(reasonAboutApproval).not.toHaveBeenCalled();
    expect(db.scan.create).toHaveBeenCalledWith({ data: expect.objectContaining({ verdict: 'suspicious', riskScore: 60 }) });
    expect(db.approval.create).toHaveBeenCalledWith({
      data: { walletId: 'wallet1', spender: SPENDER, tokenAddress: TOKEN, amount: MaxUint256.toString() },
    });
    expect(db.alert.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: 'risky_approval' }) });
    expect(dispatchAlert).toHaveBeenCalledWith('alert1');
  });

  it('marks open approvals revoked when a zero approval arrives, without alerting', async () => {
    db.wallet.findMany.mockResolvedValue([monitoredWallet('free')]);
    await processLogs([approvalLog(WALLET, '0x0')], 'sepolia');

    expect(db.approval.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ walletId: 'wallet1', status: 'active' }),
      data: { status: 'revoked', revokeTxHash: '0xabc' },
    });
    expect(db.alert.create).not.toHaveBeenCalled();
  });

  it('leaves approvals alone for non-zero approvals', async () => {
    db.wallet.findMany.mockResolvedValue([monitoredWallet('free')]);
    await processLogs([approvalLog(WALLET, UNLIMITED)], 'sepolia');
    expect(db.approval.updateMany).not.toHaveBeenCalled();
  });

  it('asks the AI with spender facts for guardian users on any plan and uses its verdict', async () => {
    const spenderInfo = { isContract: false, verified: null, contractName: null, ageDays: null };
    db.wallet.findMany.mockResolvedValue([monitoredWallet('free', WALLET, 'did:t3n:abc')]);
    (getSpenderInfo as jest.Mock).mockResolvedValue(spenderInfo);
    (reasonAboutApproval as jest.Mock).mockResolvedValue({ verdict: 'malicious', riskScore: 95, reasoning: 'EOA drainer' });

    await processLogs([approvalLog(WALLET, UNLIMITED)], 'base-sepolia');

    expect(getSpenderInfo).toHaveBeenCalledWith(SPENDER, 'base-sepolia');
    expect(reasonAboutApproval).toHaveBeenCalledWith(expect.objectContaining({ spender: SPENDER, spenderInfo }));
    expect(db.scan.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ verdict: 'malicious', riskScore: 95, reasoning: 'EOA drainer' }),
    });
    expect(db.alert.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'drainer_contract', message: 'EOA drainer' }),
    });
  });
});
