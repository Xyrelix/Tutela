import { Router } from 'express';
import { MaxUint256 } from 'ethers';
import { prisma } from '../db/client';
import { requireAuth } from '../auth/middleware';
import { requirePermission } from '../auth/rbac';
import { asyncHandler } from '../lib/asyncHandler';
import { getContractLabel } from '../lib/contract-labels';
import { getTokenInfo } from '../lib/tokenInfo';

const MAX_UINT_256 = MaxUint256.toString();

const router = Router();
router.use(requireAuth, requirePermission('alert:read'));

router.get(
  '/scans',
  asyncHandler(async (req, res) => {
    const scans = await prisma.scan.findMany({
      where: { wallet: { userId: req.user!.sub } },
      include: { wallet: { select: { address: true, chain: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json(
      scans.map((scan) => ({
        ...scan,
        spenderLabel: scan.spender ? getContractLabel(scan.spender) : null,
      }))
    );
  })
);

router.get(
  '/approvals',
  asyncHandler(async (req, res) => {
    const approvals = await prisma.approval.findMany({
      where: { wallet: { userId: req.user!.sub } },
      include: { wallet: { select: { address: true, chain: true } } },
      orderBy: { detectedAt: 'desc' },
      take: 100,
    });
    res.json(
      await Promise.all(
        approvals.map(async (approval) => ({
          ...approval,
          amount: approval.amount === MAX_UINT_256 ? 'Unlimited' : approval.amount,
          spenderLabel: getContractLabel(approval.spender),
          token: await getTokenInfo(approval.tokenAddress, approval.wallet.chain),
        }))
      )
    );
  })
);

router.get(
  '/alerts',
  asyncHandler(async (req, res) => {
    const alerts = await prisma.alert.findMany({
      where: { wallet: { userId: req.user!.sub } },
      include: { wallet: { select: { address: true, chain: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json(
      alerts.map((alert) => ({
        ...alert,
        spenderLabel: alert.spender ? getContractLabel(alert.spender) : null,
      }))
    );
  })
);

export default router;