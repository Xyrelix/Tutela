import { buildSeries, lastDays } from './routes';

jest.mock('../db/client', () => ({ prisma: {} }));

it('buckets the last 30 days of scans, alerts and enrolled users', () => {
  const days = lastDays(new Date('2026-12-10T15:00:00Z'));
  expect(days).toHaveLength(30);
  expect(days[0]).toBe('2026-11-11');
  expect(days[29]).toBe('2026-12-10');

  const { daily, growth } = buildSeries(
    days,
    [
      { createdAt: new Date('2026-12-10T01:00:00Z'), verdict: 'safe' },
      { createdAt: new Date('2026-12-10T02:00:00Z'), verdict: 'malicious' },
      { createdAt: new Date('2026-12-09T02:00:00Z'), verdict: 'ambiguous' },
      { createdAt: new Date('2026-10-01T02:00:00Z'), verdict: 'safe' }, // outside the window
    ],
    [{ createdAt: new Date('2026-12-10T02:00:00Z') }],
    [new Date('2026-10-01T00:00:00Z'), new Date('2026-12-09T23:59:00Z')]
  );

  expect(daily[29]).toEqual({ date: '2026-12-10', safe: 1, suspicious: 0, malicious: 1, alerts: 1 });
  expect(daily[28]).toMatchObject({ suspicious: 1 });
  expect(growth[0].users).toBe(1); // enrolled before the window
  expect(growth[28].users).toBe(2);
});
