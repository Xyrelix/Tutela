'use client';

import type { ReactNode } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CHAIN_META } from '@/lib/chains';

export type DailyRow = { date: string; safe: number; suspicious: number; malicious: number; alerts: number };
export type GrowthRow = { date: string; users: number };
export type ChainRow = { chain: string; wallets: number };

// Dark chart chrome and marks (dataviz reference palette, dark steps).
const SURFACE = '#101217';
const GRID = 'rgba(255,255,255,0.07)';
const AXIS = 'rgba(255,255,255,0.4)';
const SERIES = '#338ced';
// Verdicts are states, so they take the fixed status colors, always with a name beside them.
const VERDICTS = [
  { key: 'safe', label: 'Safe', color: '#0aac23' },
  { key: 'suspicious', label: 'Suspicious', color: '#fbb315' },
  { key: 'malicious', label: 'Malicious', color: '#dc3c3d' },
] as const;

const axisTick = { fill: AXIS, fontSize: 11 };
const shortDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const chainName = (chain: string) => CHAIN_META[chain]?.label ?? chain;

function Card({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6 sm:p-7">
      <h2 className="text-sm font-medium text-white">{title}</h2>
      <p className="mt-1 text-xs text-white/40">{subtitle}</p>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function TipBox({ title, rows }: { title: string; rows: { label: string; value: number; color?: string }[] }) {
  return (
    <div className="rounded-lg border border-white/10 bg-[#16191f] px-3 py-2 text-xs shadow-lg">
      <p className="text-white/50">{title}</p>
      {rows.map((row) => (
        <p key={row.label} className="mt-1 flex items-center gap-2 text-white">
          {row.color && <span className="h-2 w-2 rounded-full" style={{ background: row.color }} />}
          <span className="text-white/60">{row.label}</span>
          <span className="ml-auto pl-4 tabular-nums">{row.value.toLocaleString('en-US')}</span>
        </p>
      ))}
    </div>
  );
}

type TipProps<T> = { active?: boolean; payload?: readonly { payload?: T }[] };
const rowOf = <T,>({ active, payload }: TipProps<T>) => (active ? payload?.[0]?.payload : undefined);

function GrowthChart({ data }: { data: GrowthRow[] }) {
  const last = data[data.length - 1]?.users ?? 0;
  return (
    <Card title="Guardian users" subtitle={`Enrolled in guardian mode, last 30 days · ${last} today`}>
      <div className="h-52">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: -20 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={axisTick} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={32} />
            <YAxis allowDecimals={false} tick={axisTick} tickLine={false} axisLine={false} />
            <Tooltip
              cursor={{ stroke: AXIS, strokeWidth: 1 }}
              content={(props: TipProps<GrowthRow>) => {
                const row = rowOf(props);
                return row ? <TipBox title={shortDate(row.date)} rows={[{ label: 'Users', value: row.users }]} /> : null;
              }}
            />
            <Area
              type="monotone"
              dataKey="users"
              stroke={SERIES}
              strokeWidth={2}
              fill={SERIES}
              fillOpacity={0.1}
              activeDot={{ r: 5, fill: SERIES, stroke: SURFACE, strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

function ScansChart({ data }: { data: DailyRow[] }) {
  return (
    <Card title="Approvals scanned per day, by verdict" subtitle="Token approvals on guardian users' wallets, last 30 days">
      <div className="mb-3 flex flex-wrap gap-4 text-xs text-white/60">
        {VERDICTS.map((v) => (
          <span key={v.key} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: v.color }} />
            {v.label}
          </span>
        ))}
      </div>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -20 }} barCategoryGap={2}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={axisTick} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={32} />
            <YAxis allowDecimals={false} tick={axisTick} tickLine={false} axisLine={false} />
            <Tooltip
              cursor={{ fill: 'rgba(255,255,255,0.04)' }}
              content={(props: TipProps<DailyRow>) => {
                const row = rowOf(props);
                return row ? (
                  <TipBox
                    title={shortDate(row.date)}
                    rows={[
                      ...VERDICTS.map((v) => ({ label: v.label, value: row[v.key], color: v.color })),
                      { label: 'Alerts raised', value: row.alerts },
                    ]}
                  />
                ) : null;
              }}
            />
            {VERDICTS.map((v, i) => (
              <Bar
                key={v.key}
                dataKey={v.key}
                stackId="verdict"
                fill={v.color}
                maxBarSize={24}
                stroke={SURFACE}
                strokeWidth={1}
                radius={i === VERDICTS.length - 1 ? [4, 4, 0, 0] : 0}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

function VerdictSplit({ data }: { data: DailyRow[] }) {
  const totals = VERDICTS.map((v) => ({ ...v, value: data.reduce((sum, row) => sum + row[v.key], 0) }));
  const total = totals.reduce((sum, t) => sum + t.value, 0);
  return (
    <Card title="Verdict split" subtitle={`All ${total.toLocaleString('en-US')} approvals scanned in the last 30 days`}>
      {total === 0 ? (
        <p className="text-xs text-white/40">No approvals scanned yet.</p>
      ) : (
        <>
          <div
            className="flex h-7 gap-[2px]"
            role="img"
            aria-label={totals.map((t) => `${t.label}: ${t.value} (${Math.round((t.value / total) * 100)}%)`).join(', ')}
          >
            {totals
              .filter((t) => t.value > 0)
              .map((t) => {
                const share = Math.round((t.value / total) * 100);
                return (
                  <div
                    key={t.key}
                    title={`${t.label}: ${t.value} (${share}%)`}
                    className="flex items-center rounded px-2 text-[11px] font-medium"
                    style={{ width: `${(t.value / total) * 100}%`, background: t.color, color: t.key === 'suspicious' ? '#0b0b0b' : '#fff' }}
                  >
                    {share >= 12 ? `${share}%` : ''}
                  </div>
                );
              })}
          </div>
          <div className="mt-3 flex flex-wrap gap-4 text-xs text-white/60">
            {totals.map((t) => (
              <span key={t.key} className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: t.color }} />
                {t.label} · {t.value.toLocaleString('en-US')}
              </span>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

function ChainsChart({ data }: { data: ChainRow[] }) {
  const rows = data.map((row) => ({ ...row, name: chainName(row.chain) }));
  return (
    <Card title="Wallets watched, by chain" subtitle="Wallets guardian users added with /watch">
      {rows.length === 0 ? (
        <p className="text-xs text-white/40">No wallets watched yet.</p>
      ) : (
        <div style={{ height: Math.max(rows.length * 36, 72) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 32, bottom: 0, left: 0 }}>
              <XAxis type="number" hide allowDecimals={false} />
              <YAxis type="category" dataKey="name" width={96} tick={{ ...axisTick, fill: 'rgba(255,255,255,0.6)' }} tickLine={false} axisLine={false} />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                content={(props: TipProps<(typeof rows)[number]>) => {
                  const row = rowOf(props);
                  return row ? <TipBox title={row.name} rows={[{ label: 'Wallets', value: row.wallets }]} /> : null;
                }}
              />
              <Bar dataKey="wallets" fill={SERIES} maxBarSize={20} radius={[0, 4, 4, 0]} isAnimationActive={false}>
                <LabelList dataKey="wallets" position="right" fill="rgba(255,255,255,0.7)" fontSize={11} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

function DataTable({ daily, growth }: { daily: DailyRow[]; growth: GrowthRow[] }) {
  return (
    <details className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6 text-xs text-white/60 sm:p-7">
      <summary className="cursor-pointer text-white/70">View the numbers as a table</summary>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left tabular-nums">
          <thead className="text-white/40">
            <tr>
              <th className="py-1 pr-4 font-normal">Day</th>
              <th className="py-1 pr-4 font-normal">Users</th>
              {VERDICTS.map((v) => (
                <th key={v.key} className="py-1 pr-4 font-normal">
                  {v.label}
                </th>
              ))}
              <th className="py-1 font-normal">Alerts</th>
            </tr>
          </thead>
          <tbody>
            {[...daily].reverse().map((row, i) => (
              <tr key={row.date} className="border-t border-white/[0.05]">
                <td className="py-1 pr-4">{shortDate(row.date)}</td>
                <td className="py-1 pr-4">{growth[growth.length - 1 - i]?.users ?? 0}</td>
                {VERDICTS.map((v) => (
                  <td key={v.key} className="py-1 pr-4">
                    {row[v.key]}
                  </td>
                ))}
                <td className="py-1">{row.alerts}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function GuardianCharts({ daily, growth, chains }: { daily: DailyRow[]; growth: GrowthRow[]; chains: ChainRow[] }) {
  return (
    <div className="mt-6 flex flex-col gap-6">
      <GrowthChart data={growth} />
      <ScansChart data={daily} />
      <div className="grid gap-6 md:grid-cols-2">
        <VerdictSplit data={daily} />
        <ChainsChart data={chains} />
      </div>
      <DataTable daily={daily} growth={growth} />
    </div>
  );
}
