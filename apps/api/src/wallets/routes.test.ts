import express from 'express';
import request from 'supertest';
import walletRouter from './routes';
import { prisma } from '../db/client';

jest.mock('../db/client', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    wallet: { findFirst: jest.fn(), create: jest.fn(), count: jest.fn() },
  },
}));
jest.mock('../auth/middleware', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { sub: 'u1', role: 'user', permissions: [] };
    next();
  },
}));
jest.mock('../auth/rbac', () => ({ requirePermission: () => (_req: unknown, _res: unknown, next: () => void) => next() }));
jest.mock('../monitoring/watchedOwners', () => ({ syncWatchedOwnersInBackground: jest.fn() }));

const db = prisma as unknown as {
  user: { findUnique: jest.Mock };
  wallet: { findFirst: jest.Mock; create: jest.Mock; count: jest.Mock };
};
const app = express().use(express.json()).use('/wallets', walletRouter);
const ADDRESS = '0xAbC0000000000000000000000000000000000001';
const add = (body: object) => request(app).post('/wallets').send(body);

describe('POST /wallets', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    db.user.findUnique.mockResolvedValue({ id: 'u1', plan: 'enterprise' });
    db.wallet.findFirst.mockResolvedValue(null);
    db.wallet.create.mockImplementation(({ data }) => Promise.resolve({ id: 'w1', ...data }));
  });

  it.each([
    ['blank address', { address: '', chain: 'sepolia' }],
    ['emoji address', { address: '0x🔥', chain: 'sepolia' }],
    ['ENS name', { address: 'vitalik.eth', chain: 'sepolia' }],
    ['unknown chain', { address: ADDRESS, chain: 'dogechain' }],
    ['blank chain', { address: ADDRESS, chain: '   ' }],
  ])('rejects %s with 400', async (_name, body) => {
    expect((await add(body)).status).toBe(400);
    expect(db.wallet.create).not.toHaveBeenCalled();
  });

  it('trims and lowercases the address before saving', async () => {
    const res = await add({ address: `  ${ADDRESS} `, chain: 'sepolia' });
    expect(res.status).toBe(201);
    expect(res.body.address).toBe(ADDRESS.toLowerCase());
  });

  it('returns 409 for a wallet already monitored, whatever its case', async () => {
    db.wallet.findFirst.mockResolvedValue({ id: 'w0' });
    const res = await add({ address: ADDRESS.toUpperCase().replace('0X', '0x'), chain: 'sepolia' });
    expect(res.status).toBe(409);
    expect(db.wallet.create).not.toHaveBeenCalled();
  });

  it('returns 409, not 500, when a double submit hits the unique index', async () => {
    db.wallet.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
    expect((await add({ address: ADDRESS, chain: 'sepolia' })).status).toBe(409);
  });
});
