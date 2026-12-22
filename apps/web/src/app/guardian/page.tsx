import Link from 'next/link';
import { GuardianCharts, type ChainRow, type DailyRow, type GrowthRow } from '@/components/GuardianCharts';

export const metadata = {
  title: 'Guardian mode — Tutela',
  description: 'Private wallet alerts on Terminal 3: live usage numbers.',
};

// Rebuilt at most once a minute, so the numbers stay live without hitting the API on every visit.
export const revalidate = 60;

type Stats = {
  users: number;
  wallets: number;
  scans: number;
  alerts: number;
  contractId: string | null;
  orgDid: string | null;
  daily?: DailyRow[];
  growth?: GrowthRow[];
  chains?: ChainRow[];
};

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

async function getStats(): Promise<Stats | null> {
  try {
    const res = await fetch(`${API_URL}/api/guardian/stats`, { next: { revalidate } });
    return res.ok ? ((await res.json()) as Stats) : null;
  } catch {
    return null;
  }
}

export default async function GuardianPage() {
  const stats = await getStats();
  const tiles: [string, number | undefined, string][] = [
    ['Guardian users', stats?.users, 'Each with their own T3 identity'],
    ['Wallets watched', stats?.wallets, 'Across all supported chains'],
    ['Approvals scanned', stats?.scans, 'Checked by the risk engine'],
    ['Alerts raised', stats?.alerts, 'Sent from inside the enclave'],
  ];

  return (
    <main className="min-h-screen bg-[#090a0d] px-5 py-10 text-white sm:px-8 lg:px-10">
      <div className="mx-auto max-w-4xl">
        <div className="border-b border-white/[0.08] pb-8">
          <div className="mb-5 flex items-center gap-2 text-[10px] tracking-[0.22em] text-[#8b9eff] uppercase">
            <span className="h-1.5 w-1.5 rounded-full bg-[#8b9eff]" />
            Guardian mode · Terminal 3
          </div>
          <h1 className="font-sans text-4xl leading-none tracking-[-0.04em] break-words sm:text-5xl md:text-6xl">
            Wallet alerts,
            <br />
            <span className="text-white/40">without the paper trail.</span>
          </h1>
          <p className="mt-5 max-w-lg text-sm leading-6 text-white/45">
            Your Telegram chat is sealed in a Terminal 3 enclave, and alerts are sent from inside
            it. Tutela&apos;s database never links your wallets to you. Free while in beta.
          </p>
          <a
            href="https://t.me/tutela_alert_bot"
            className="mt-7 inline-flex items-center gap-2 rounded-full bg-[#2457ff] px-5 py-3 text-sm font-medium text-white shadow-[0_0_30px_rgba(36,87,255,0.22)]"
          >
            Open the bot and send /guardian
          </a>
          <p className="mt-3 text-xs text-white/45">
            No Telegram app on this computer?{' '}
            <a
              href="https://web.telegram.org/k/#@tutela_alert_bot"
              target="_blank"
              rel="noreferrer"
              className="text-white underline-offset-2 hover:underline"
            >
              Open it in Telegram Web
            </a>
            .
          </p>
          <p className="mt-2 text-xs text-white/45">
            Already watching a wallet?{' '}
            <Link href="/guardian/try" className="text-white underline-offset-2 hover:underline">
              Send a test approval on Sepolia
            </Link>{' '}
            and see the alert arrive.
          </p>
        </div>

        {stats ? (
          <div className="mt-8 grid gap-px overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.08] sm:grid-cols-2 md:grid-cols-4">
            {tiles.map(([label, value, detail]) => (
              <div key={label} className="bg-[#101217] p-6 sm:p-7">
                <p className="text-[11px] text-white/40">{label}</p>
                <p className="mt-5 text-3xl font-medium tracking-[-0.05em]">
                  {(value ?? 0).toLocaleString('en-US')}
                </p>
                <p className="mt-2 text-xs text-[#6dce9a]/80">{detail}</p>
              </div>
            ))}
          </div>
        ) : null}
        {stats?.daily && stats.growth && stats.chains ? (
          <GuardianCharts daily={stats.daily} growth={stats.growth} chains={stats.chains} />
        ) : stats ? null : (
          <p className="mt-8 text-sm text-white/45">Live numbers are unavailable right now. Try again in a minute.</p>
        )}

        <div className="mt-6 rounded-2xl border border-white/[0.08] bg-[#101217] p-6 text-xs leading-6 text-white/45 sm:p-7">
          <p className="text-[11px] tracking-[0.16em] text-white/30 uppercase">How it works</p>
          <ol className="mt-3 list-decimal space-y-1 pl-4">
            <li>Send /guardian to the bot and sign in with your email. Terminal 3 gives you your own identity.</li>
            <li>Your chat id is sealed in the guardian contract, under your identity, not in Tutela&apos;s database.</li>
            <li>Add wallets with /watch. When a risky approval hits one, Tutela&apos;s agent asks the enclave to alert you.</li>
            <li>Send /forget at any time and the sealed data is deleted.</li>
          </ol>
          {stats?.contractId && (
            <p className="mt-4 font-mono text-[11px] break-all text-white/35">
              Contract {stats.contractId} · Org {stats.orgDid} · Terminal 3 testnet
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
