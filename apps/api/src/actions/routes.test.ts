import express from 'express';
import request from 'supertest';
import actionsRouter from './routes';
import { prisma } from '../db/client';

jest.mock('../db/client', () => ({ prisma: { approval: { findUnique: jest.fn() } } }));
jest.mock('../auth/middleware', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { sub: 'u1', role: 'user', permissions: [] };
    next();
  },
}));
jest.mock('../auth/rbac', () => ({ requirePermission: () => (_req: unknown, _res: unknown, next: () => void) => next() }));
jest.mock('./telegramBot', () => ({ generateTelegramLinkCode: jest.fn() }));

const findApproval = prisma.approval.findUnique as jest.Mock;
const app = express().use(express.json()).use('/actions', actionsRouter);
const approval = (status: string) => ({
  id: 'a1',
  status,
  tokenAddress: '0x3333333333333333333333333333333333333333',
  spender: '0x2222222222222222222222222222222222222222',
  wallet: { userId: 'u1' },
});

describe('GET /actions/revoke/:id', () => {
  it('builds approve(spender, 0) for an active approval', async () => {
    findApproval.mockResolvedValue(approval('active'));
    const res = await request(app).get('/actions/revoke/a1');
    expect(res.status).toBe(200);
    expect(res.body.to).toBe(approval('active').tokenAddress);
  });

  it('refuses to prepare a second revoke once one tab has revoked it', async () => {
    findApproval.mockResolvedValue(approval('revoked'));
    expect((await request(app).get('/actions/revoke/a1')).status).toBe(409);
  });

  it("hides another user's approval", async () => {
    findApproval.mockResolvedValue({ ...approval('active'), wallet: { userId: 'u2' } });
    expect((await request(app).get('/actions/revoke/a1')).status).toBe(404);
  });
});
