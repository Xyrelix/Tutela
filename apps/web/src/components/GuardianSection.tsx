'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { LockKey, ShieldCheck, TelegramLogo } from '@phosphor-icons/react';

const steps = [
  {
    icon: TelegramLogo,
    title: 'Start in Telegram',
    detail: 'Send /guardian to the Tutela bot and sign in with your email. No wallet connection needed.',
  },
  {
    icon: LockKey,
    title: 'Your chat, sealed',
    detail: 'Your Telegram chat is sealed in a Terminal 3 enclave under your own identity, not in our database.',
  },
  {
    icon: ShieldCheck,
    title: 'Alerts from the enclave',
    detail: 'Add wallets with /watch. When a risky approval lands, the alert is sent from inside the enclave.',
  },
];

export function GuardianSection() {
  return (
    <section id="guardian" className="mx-auto max-w-7xl px-5 py-24 sm:px-8 lg:px-10">
      <div className="mx-auto max-w-2xl text-center">
        <p className="mb-5 text-[11px] tracking-[0.22em] text-[#8b9eff] uppercase">
          Guardian mode · Terminal 3
        </p>
        <h2 className="font-sans text-5xl leading-none tracking-[-0.04em] text-white sm:text-6xl">
          Wallet alerts,
          <br />
          <span className="text-white/40">without the paper trail.</span>
        </h2>
        <p className="mt-6 text-sm leading-6 text-white/45">
          Guardian mode watches your wallets and alerts you on Telegram, while Tutela never links
          those wallets to you. Free on every plan while in beta. Turn it off with /forget and the
          sealed data is deleted.
        </p>
      </div>
      <div className="mx-auto mt-12 grid max-w-4xl gap-4 sm:grid-cols-3">
        {steps.map((step, index) => (
          <motion.div
            key={step.title}
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-80px' }}
            transition={{ delay: index * 0.1, duration: 0.5, ease: 'easeOut' }}
            whileHover={{ y: -4 }}
            className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6 transition-colors hover:bg-[#13161c]"
          >
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-[#8b9eff]">
              <step.icon className="h-4 w-4" />
            </span>
            <h3 className="mt-4 text-sm font-medium text-white">{step.title}</h3>
            <p className="mt-2 text-xs leading-5 text-white/45">{step.detail}</p>
          </motion.div>
        ))}
      </div>
      <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
        <a
          href="https://t.me/tutela_alert_bot"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 rounded-full bg-[#2457ff] px-5 py-3 text-sm font-medium text-white shadow-[0_0_30px_rgba(36,87,255,0.22)]"
        >
          <TelegramLogo className="h-4 w-4" />
          Turn on guardian mode
        </a>
        <Link href="/guardian" className="text-sm text-white/60 transition-colors hover:text-white">
          See live usage →
        </Link>
      </div>
    </section>
  );
}
