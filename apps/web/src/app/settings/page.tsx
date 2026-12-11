'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  CheckCircle,
  TelegramLogo,
  Copy,
} from '@phosphor-icons/react';
import { getGuardianLinkCode, getMe, getTelegramLinkCode, Me, TelegramLinkCode } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';

function secondsUntil(iso: string) {
  return Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000));
}

function shortWallet(address: string) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export default function SettingsPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [linkCode, setLinkCode] = useState<TelegramLinkCode | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [generating, setGenerating] = useState(false);
  // The /start line for guardian mode, shown once the bot was opened, for when Telegram drops it.
  const [guardianStart, setGuardianStart] = useState<string | null>(null);
  const [guardianFailed, setGuardianFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [walletCopied, setWalletCopied] = useState(false);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    getMe()
      .then(setMe)
      .catch(() => setError('Could not load your account.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!linkCode) return;

    const tick = () => {
      const remaining = secondsUntil(linkCode.expiresAt);
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        setLinkCode(null);
      }
    };
    tick();

    const countdown = window.setInterval(tick, 1000);
    pollRef.current = window.setInterval(async () => {
      const fresh = await getMe().catch(() => null);
      if (fresh?.telegramLinked) {
        setMe(fresh);
        setLinkCode(null);
      }
    }, 3000);

    return () => {
      window.clearInterval(countdown);
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [linkCode]);

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    try {
      const result = await getTelegramLinkCode();
      setLinkCode(result);
    } catch {
      setError('Could not generate a linking code.');
    } finally {
      setGenerating(false);
    }
  }

  // Opens the bot with a one-time code, so guardian mode attaches to this account and its wallets.
  async function openGuardian() {
    // Opened before the request so the browser treats it as part of the click, not a popup.
    const tab = window.open('', '_blank');
    setGuardianFailed(false);
    try {
      const { code, botUsername } = await getGuardianLinkCode();
      const url = `https://t.me/${botUsername ?? 'tutela_alert_bot'}?start=guardian-${code}`;
      setGuardianStart(`/start guardian-${code}`);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      }
      else window.location.href = url;
    } catch {
      tab?.close();
      setGuardianFailed(true);
    }
  }

  async function copyCode() {
    if (!linkCode) return;
    await navigator.clipboard.writeText(linkCode.code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  async function copyWallet() {
    if (!me) return;
    await navigator.clipboard.writeText(me.walletAddress);
    setWalletCopied(true);
    window.setTimeout(() => setWalletCopied(false), 1600);
  }

  const deepLink = linkCode?.botUsername
    ? `https://t.me/${linkCode.botUsername}?start=${linkCode.code}`
    : null;
  const isFreePlan = me?.plan === 'free';

  return (
    <main className="min-h-screen bg-[#090a0d] px-5 py-10 text-white sm:px-8 lg:px-10">
      <div className="mx-auto max-w-4xl">
        <div className="border-b border-white/[0.08] pb-8">
          <div className="mb-5 flex items-center gap-2 text-[10px] tracking-[0.22em] text-[#8b9eff] uppercase">
            <span className="h-1.5 w-1.5 rounded-full bg-[#8b9eff]" />
            Account
          </div>
          <h1 className="font-sans text-4xl leading-none tracking-[-0.04em] break-words sm:text-5xl md:text-6xl">
            Your account,
            <br />
            <span className="text-white/40">your controls.</span>
          </h1>
          <p className="mt-5 max-w-lg text-sm leading-6 text-white/45">
            Manage the wallet you sign in with, your plan, and how Tutela reaches you when it
            matters.
          </p>
        </div>

        {loading ? (
          <div className="mt-8 space-y-6">
            <div className="grid gap-px overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.08] md:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="space-y-4 bg-[#101217] p-6 sm:p-7">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-8 w-20" />
                  <Skeleton className="h-3 w-24" />
                </div>
              ))}
            </div>
            <Skeleton className="h-20 rounded-2xl" />
            <Skeleton className="h-32 rounded-2xl" />
          </div>
        ) : error && !me ? (
          <p className="mt-8 text-sm text-[#ff6257]">{error}</p>
        ) : me ? (
          <div className="mt-8 flex flex-col gap-6">
            <div className="grid gap-px overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.08] md:grid-cols-3">
              {[
                ['Plan', me.plan, me.plan === 'free' ? 'Upgrade anytime' : 'Full access'],
                ['Wallet', shortWallet(me.walletAddress), 'Signed in with'],
                [
                  'Telegram',
                  me.telegramGuardian ? 'Guardian' : me.telegramLinked ? 'Linked' : 'Not linked',
                  me.telegramGuardian
                    ? 'Chat sealed in T3'
                    : me.telegramLinked
                      ? 'Alerts are active'
                      : 'Connect to get alerts',
                ],
              ].map(([label, value, detail], index) => (
                <motion.div
                  key={label as string}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: index * 0.08 }}
                  className="bg-[#101217] p-6 transition-colors duration-300 hover:bg-[#14171e] sm:p-7"
                >
                  <div className="flex items-center justify-between text-[11px] text-white/40">
                    <span>{label as string}</span>
                  </div>
                  <p className="mt-5 text-3xl font-medium tracking-[-0.05em] text-white capitalize">
                    {value as string}
                  </p>
                  <p className="mt-2 text-xs text-[#6dce9a]/80">{detail as string}</p>
                </motion.div>
              ))}
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6 sm:p-7">
              <p className="text-[11px] tracking-[0.16em] text-white/30 uppercase">
                Wallet address
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <span className="min-w-0 max-w-full break-all rounded-lg border border-white/10 bg-white/[0.04] px-4 py-2 font-mono text-sm text-white/80">
                  {me.walletAddress}
                </span>
                <button
                  type="button"
                  onClick={copyWallet}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/10 px-3 text-xs text-white/60 hover:border-white/25 hover:text-white"
                >
                  {walletCopied ? (
                    <CheckCircle className="h-3.5 w-3.5 text-[#6dce9a]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {walletCopied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6 sm:p-7">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-[#8b9eff]">
                    <TelegramLogo className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-base font-medium">Telegram alerts</h2>
                    <p className="mt-1 text-xs text-white/40">
                      Get risky-approval and drainer alerts sent straight to Telegram.
                    </p>
                  </div>
                </div>
                {me.telegramLinked && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#6dce9a]/10 px-3 py-1 text-[11px] text-[#6dce9a]">
                    {me.telegramGuardian ? 'Guardian mode' : 'Connected'}
                  </span>
                )}
              </div>

              {me.telegramGuardian && (
                <p className="mt-6 border-t border-white/[0.07] pt-5 text-xs text-white/45">
                  Your Telegram chat is sealed in a Terminal 3 enclave, and alerts are sent from inside
                  it. Tutela stores no chat id. Turn it off with /forget in the bot.
                </p>
              )}

              {!me.telegramGuardian && !(isFreePlan && !me.telegramLinked) && (
                <p className="mt-6 border-t border-white/[0.07] pt-5 text-xs text-white/45">
                  Want alerts without Tutela storing your chat? Free on every plan:{' '}
                  <button
                    type="button"
                    onClick={openGuardian}
                    className="text-white underline-offset-2 hover:underline"
                  >
                    turn on guardian mode
                  </button>{' '}
                  in the Tutela bot, for this account and its wallets.{' '}
                  <Link href="/guardian" className="text-white/70 underline-offset-2 hover:underline">
                    How it works
                  </Link>
                </p>
              )}

              {!me.telegramLinked && isFreePlan && (
                <div className="mt-6 border-t border-white/[0.07] pt-5">
                  <p className="text-xs leading-5 text-white/45">
                    Get Telegram alerts free with{' '}
                    <button
                      type="button"
                      onClick={openGuardian}
                      className="text-white underline-offset-2 hover:underline"
                    >
                      guardian mode
                    </button>
                    : it opens the Tutela bot for this account, and Tutela never stores your chat.{' '}
                    <Link href="/guardian" className="text-white/70 underline-offset-2 hover:underline">
                      How it works
                    </Link>
                    . Or{' '}
                    <Link href="/#pricing" className="text-white hover:text-[#6dce9a]">
                      upgrade to Sentinel
                    </Link>{' '}
                    to link Telegram to this account directly.
                  </p>
                </div>
              )}

              {!me.telegramGuardian && (guardianStart || guardianFailed) && (
                <p className="mt-3 text-xs text-white/45">
                  {guardianFailed ? (
                    'Could not open guardian mode. Please try again.'
                  ) : (
                    <>
                      Bot didn&apos;t open, or no sign-up message?{' '}
                      <a
                        href="https://web.telegram.org/k/#@tutela_alert_bot"
                        target="_blank"
                        rel="noreferrer"
                        className="text-white underline-offset-2 hover:underline"
                      >
                        Open it in Telegram Web
                      </a>{' '}
                      and send{' '}
                      <code className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[11px]">{guardianStart}</code>{' '}
                      within 10 minutes.
                    </>
                  )}
                </p>
              )}

              {!me.telegramLinked && !isFreePlan && (
                <div className="mt-6 border-t border-white/[0.07] pt-5">
                  {!linkCode ? (
                    <motion.button
                      type="button"
                      onClick={handleGenerate}
                      disabled={generating}
                      whileHover={generating ? undefined : { scale: 1.02 }}
                      whileTap={generating ? undefined : { scale: 0.97 }}
                      transition={{ type: 'spring', stiffness: 400, damping: 17 }}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#2457ff] px-4 py-2.5 text-xs font-medium disabled:opacity-50"
                    >
                      {generating ? 'Generating…' : 'Generate linking code'}
                    </motion.button>
                  ) : (
                    <div className="flex flex-col gap-4">
                      <div className="flex items-center gap-3">
                        <span className="rounded-lg border border-white/10 bg-white/[0.04] px-4 py-2 font-mono text-lg tracking-[0.2em]">
                          {linkCode.code}
                        </span>
                        <button
                          type="button"
                          onClick={copyCode}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/10 px-3 text-xs text-white/60 hover:border-white/25 hover:text-white"
                        >
                          {copied ? (
                            <CheckCircle className="h-3.5 w-3.5 text-[#6dce9a]" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copied ? 'Copied' : 'Copy'}
                        </button>
                      </div>

                      {deepLink ? (
                        <a
                          href={deepLink}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex w-fit items-center gap-2 rounded-lg bg-[#6dce9a] px-4 py-2.5 text-xs font-medium text-[#08110d]"
                        >
                          Open Telegram &amp; link
                        </a>
                      ) : null}
                      {deepLink ? (
                        <p className="text-xs text-white/45">
                          No Telegram app?{' '}
                          <a
                            href={`https://web.telegram.org/k/#@${linkCode.botUsername}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-white underline-offset-2 hover:underline"
                          >
                            Open it in Telegram Web
                          </a>{' '}
                          and send{' '}
                          <code className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[11px]">
                            /start {linkCode.code}
                          </code>
                        </p>
                      ) : (
                        <p className="text-xs text-white/45">
                          Message the Tutela Telegram bot with{' '}
                          <code className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[11px]">
                            /start {linkCode.code}
                          </code>
                        </p>
                      )}

                      <p className="text-xs text-white/30">
                        Expires in {secondsLeft}s — this page checks automatically once you&apos;ve
                        linked.
                      </p>
                    </div>
                  )}
                  {error && <p className="mt-3 text-xs text-[#ff6257]">{error}</p>}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}
