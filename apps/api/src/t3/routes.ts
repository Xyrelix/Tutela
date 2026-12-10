import { Router } from 'express';
import { prisma } from '../db/client';
import { asyncHandler } from '../lib/asyncHandler';

const router = Router();

// Public, aggregate-only numbers for the /guardian page: no addresses, no DIDs of users.
router.get(
  '/stats',
  asyncHandler(async (_req, res) => {
    const guardian = { t3Did: { not: null } };
    const [users, wallets, scans, alerts] = await Promise.all([
      prisma.user.count({ where: guardian }),
      prisma.wallet.count({ where: { user: guardian } }),
      prisma.scan.count({ where: { wallet: { user: guardian } } }),
      prisma.alert.count({ where: { wallet: { user: guardian } } }),
    ]);
    res.set('Cache-Control', 'public, max-age=60');
    res.json({
      users,
      wallets,
      scans,
      alerts,
      // Public identifiers, so anyone can check the contract and org on Terminal 3.
      contractId: process.env.T3_GUARDIAN_CONTRACT?.trim() ?? null,
      orgDid: process.env.T3_ORG_DID?.trim() ?? null,
    });
  })
);

export default router;
