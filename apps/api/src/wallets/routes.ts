import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/client';
import { requireAuth } from '../auth/middleware';
import { requirePermission } from '../auth/rbac';
import { asyncHandler } from '../lib/asyncHandler';
import { getWalletLimit } from '../lib/plans';
import { syncWatchedOwnersInBackground } from '../monitoring/watchedOwners';
import { SUPPORTED_CHAINS } from '../monitoring/webhook';

const router = Router();

router.use(requireAuth);

const walletSchema = z.object({
  address: z
    .string()
    .trim()
    .regex(/^0x[a-fA-F0-9]{40}$/, 'Invalid EVM address')
    .transform((address) => address.toLowerCase()),
  chain: z.string().refine((chain) => SUPPORTED_CHAINS.includes(chain), 'Unsupported chain'),
});

const DUPLICATE_WALLET = 'This wallet is already monitored on that chain.';

router.get(
  '/',
  requirePermission('wallet:read'),
  asyncHandler(async (req, res) => {
    const wallets = await prisma.wallet.findMany({
      where: { userId: req.user!.sub },
      orderBy: { createdAt: 'desc' },
    });
    res.json(wallets);
  })
);

router.post(
  '/',
  requirePermission('wallet:write'),
  asyncHandler(async (req, res) => {
    const parsed = walletSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }

    const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const walletLimit = getWalletLimit(user.plan);
    if (walletLimit !== null) {
      const walletCount = await prisma.wallet.count({ where: { userId: user.id } });
      if (walletCount >= walletLimit) {
        res.status(403).json({
          error: `Your plan is limited to ${walletLimit} monitored wallets. Upgrade for more.`,
        });
        return;
      }
    }

    // Older rows may be checksummed, so the duplicate check ignores case. The unique
    // index still catches a double-submitted form racing past it.
    const existing = await prisma.wallet.findFirst({
      where: {
        userId: user.id,
        chain: parsed.data.chain,
        address: { equals: parsed.data.address, mode: 'insensitive' },
      },
    });
    if (existing) {
      res.status(409).json({ error: DUPLICATE_WALLET });
      return;
    }

    let wallet;
    try {
      wallet = await prisma.wallet.create({ data: { ...parsed.data, userId: user.id } });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        res.status(409).json({ error: DUPLICATE_WALLET });
        return;
      }
      throw err;
    }
    syncWatchedOwnersInBackground();
    res.status(201).json(wallet);
  })
);

router.delete(
  '/:id',
  requirePermission('wallet:write'),
  asyncHandler(async (req, res) => {
    const wallet = await prisma.wallet.findUnique({ where: { id: req.params.id } });
    if (!wallet || wallet.userId !== req.user!.sub) {
      res.status(404).json({ error: 'Wallet not found' });
      return;
    }

    await prisma.wallet.delete({ where: { id: wallet.id } });
    syncWatchedOwnersInBackground();
    res.status(204).send();
  })
);

export default router;
