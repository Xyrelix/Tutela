'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CHAIN_META, explorerAddressUrl, explorerTxUrl, switchWalletToChain } from '@/lib/chains';

// Opened from a Telegram alert's "Revoke this approval" button: /revoke?chain=&token=&spender=.
// No sign-in, so guardian users who only use the bot can revoke too. The page only ever
// sends approve(spender, 0), so a tampered link can at worst remove an allowance.
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function revokeData(spender: string): string {
  return `0x095ea7b3${spender.slice(2).toLowerCase().padStart(64, '0')}${'0'.repeat(64)}`;
}

function RevokeForm() {
  const params = useSearchParams();
  const chain = params.get('chain') ?? '';
  const token = params.get('token') ?? '';
  const spender = params.get('spender') ?? '';
  const meta = CHAIN_META[chain];
  const valid = Boolean(meta?.network) && ADDRESS_RE.test(token) && ADDRESS_RE.test(spender);

  const [busy, setBusy] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function revoke() {
    if (!window.ethereum || !meta?.network) {
      setNotice('No browser wallet found. Open this page in your wallet app’s browser (MetaMask, Rabby…).');
      return;
    }
    setNotice(null);
    setBusy(true);
    try {
      const [from] = (await window.ethereum.request({ method: 'eth_requestAccounts' })) as string[];
      const wanted = `0x${meta.network.chainId.toString(16)}`;
      const current = async () => ((await window.ethereum!.request({ method: 'eth_chainId' })) as string).toLowerCase();
      if ((await current()) !== wanted) {
        // Some phone wallets never answer a switch request; stop waiting after 20s.
        await Promise.race([switchWalletToChain(chain), new Promise((resolve) => setTimeout(resolve, 20_000))]);
      }
      if ((await current()) !== wanted) {
        setNotice(`Switch your wallet to ${meta.label}, then try again.`);
        return;
      }
      const hash = (await window.ethereum.request({
        method: 'eth_sendTransaction',
        params: [{ from, to: token, data: revokeData(spender), value: '0x0' }],
      })) as string;
      setTxHash(hash);
    } catch (err) {
      const { message = '', code } = err as { message?: string; code?: number };
      setNotice(
        code === 4001
          ? 'You cancelled it in your wallet.'
          : /insufficient funds/i.test(message)
            ? `This wallet has no ${meta.label} gas money. Top it up, then try again.`
            : `The revoke was not sent. Your wallet said: ${message || 'no reason given'}`
      );
    } finally {
      setBusy(false);
    }
  }

  if (!valid) {
    return (
      <p className="mt-8 text-sm text-[#ffb15c]">
        This revoke link is incomplete. Open it again from the alert in Telegram.
      </p>
    );
  }

  const row = 'flex flex-col gap-1 border-b border-white/[0.06] py-3 last:border-0';
  const link = 'font-mono text-xs break-all text-white/80 underline-offset-2 hover:underline';

  return (
    <>
      <div className="mt-8 rounded-2xl border border-white/[0.08] bg-[#101217] p-6">
        <div className={row}>
          <span className="text-[10px] tracking-[0.18em] text-white/40 uppercase">Network</span>
          <span className="text-sm">{meta.label}</span>
        </div>
        <div className={row}>
          <span className="text-[10px] tracking-[0.18em] text-white/40 uppercase">Token</span>
          <a href={explorerAddressUrl(chain, token)} target="_blank" rel="noreferrer" className={link}>
            {token}
          </a>
        </div>
        <div className={row}>
          <span className="text-[10px] tracking-[0.18em] text-white/40 uppercase">Spender losing access</span>
          <a href={explorerAddressUrl(chain, spender)} target="_blank" rel="noreferrer" className={link}>
            {spender}
          </a>
        </div>
      </div>

      <p className="mt-5 text-xs leading-5 text-white/45">
        Connect the wallet that gave the approval. This sends one transaction that sets the allowance to zero. It
        can&apos;t move your tokens, and it costs a little gas.
      </p>

      <button
        type="button"
        onClick={revoke}
        disabled={busy || Boolean(txHash)}
        className="mt-5 inline-flex items-center justify-center rounded-full bg-[#2457ff] px-5 py-3 text-sm font-medium text-white disabled:opacity-50"
      >
        {busy ? 'Confirm in your wallet…' : txHash ? 'Revoke sent' : 'Revoke approval'}
      </button>

      {txHash && (
        <p className="mt-4 text-xs leading-5 text-[#6dce9a]">
          Revoke sent. The spender loses access once it confirms.{' '}
          <a href={explorerTxUrl(chain, txHash)} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            View it on the explorer
          </a>
        </p>
      )}
      {notice && <p className="mt-4 text-sm text-[#ffb15c]">{notice}</p>}
    </>
  );
}

export default function RevokePage() {
  return (
    <main className="min-h-screen bg-[#090a0d] px-5 py-10 text-white sm:px-8 lg:px-10">
      <div className="mx-auto max-w-2xl">
        <div className="mb-5 flex items-center gap-2 text-[10px] tracking-[0.22em] text-[#8b9eff] uppercase">
          <span className="h-1.5 w-1.5 rounded-full bg-[#8b9eff]" />
          Tutela · revoke
        </div>
        <h1 className="font-sans text-4xl leading-none tracking-[-0.04em] sm:text-5xl">
          Revoke this
          <br />
          <span className="text-white/40">approval.</span>
        </h1>
        <Suspense fallback={null}>
          <RevokeForm />
        </Suspense>
      </div>
    </main>
  );
}
