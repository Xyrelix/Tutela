import { Router } from 'express';
import { prisma } from '../db/client';
import { asyncHandler } from '../lib/asyncHandler';

const router = Router();
const DAYS = 30;
const DAY_MS = 86_400_000;

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

/** The last `days` calendar days (UTC), oldest first, as YYYY-MM-DD. */
export function lastDays(now: Date, days = DAYS): string[] {
  return Array.from({ length: days }, (_, i) => dayKey(new Date(now.getTime() - (days - 1 - i) * DAY_MS)));
}

type Verdict = 'safe' | 'suspicious' | 'malicious';

/** Bucket scans per day by verdict, and count guardian users enrolled by the end of each day. */
export function buildSeries(
  days: string[],
  scans: { createdAt: Date; verdict: string }[],
  alerts: { createdAt: Date }[],
  enrolled: Date[]
) {
  const byDay = new Map(days.map((date) => [date, { date, safe: 0, suspicious: 0, malicious: 0, alerts: 0 }]));
  for (const s of scans) {
    const row = byDay.get(dayKey(s.createdAt));
    const verdict: Verdict = s.verdict === 'safe' || s.verdict === 'malicious' ? s.verdict : 'suspicious';
    if (row) row[verdict] += 1;
  }
  for (const a of alerts) {
    const row = byDay.get(dayKey(a.createdAt));
    if (row) row.alerts += 1;
  }
  const sorted = enrolled.map(dayKey).sort();
  const growth = days.map((date) => ({ date, users: sorted.filter((d) => d <= date).length }));
  return { daily: [...byDay.values()], growth };
}

// Public, aggregate-only numbers for the /guardian page: no addresses, no DIDs of users.
router.get(
  '/stats',
  asyncHandler(async (_req, res) => {
    const guardian = { t3Did: { not: null } };
    const ofGuardian = { wallet: { user: guardian } };
    const days = lastDays(new Date());
    const since = new Date(`${days[0]}T00:00:00Z`);
    // ponytail: rows are bucketed in JS; move to SQL date_trunc when scans per month reach ~100k.
    const [users, wallets, scans, alerts, enrolled, recentScans, recentAlerts, chains] = await Promise.all([
      prisma.user.count({ where: guardian }),
      prisma.wallet.count({ where: { user: guardian } }),
      prisma.scan.count({ where: ofGuardian }),
      prisma.alert.count({ where: ofGuardian }),
      prisma.user.findMany({ where: guardian, select: { guardianSince: true, createdAt: true } }),
      prisma.scan.findMany({ where: { ...ofGuardian, createdAt: { gte: since } }, select: { createdAt: true, verdict: true } }),
      prisma.alert.findMany({ where: { ...ofGuardian, createdAt: { gte: since } }, select: { createdAt: true } }),
      prisma.wallet.groupBy({ by: ['chain'], where: { user: guardian }, _count: { _all: true } }),
    ]);
    res.set('Cache-Control', 'public, max-age=60');
    res.json({
      users,
      wallets,
      scans,
      alerts,
      ...buildSeries(days, recentScans, recentAlerts, enrolled.map((u) => u.guardianSince ?? u.createdAt)),
      chains: chains
        .map((c) => ({ chain: c.chain, wallets: c._count._all }))
        .sort((a, b) => b.wallets - a.wallets),
      // Public identifiers, so anyone can check the contract and org on Terminal 3.
      contractId: process.env.T3_GUARDIAN_CONTRACT?.trim() ?? null,
      orgDid: process.env.T3_ORG_DID?.trim() ?? null,
    });
  })
);

export default router;
