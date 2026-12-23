'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { switchWalletToChain } from '@/lib/chains';

// Sepolia testnet only. The page refuses to send on any other chain, so nobody can
// approve real tokens by mistake.
const SEPOLIA_CHAIN_ID = '0xaa36a7';
const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
// An unknown address, so the approval is scored risky and raises an alert.
const TEST_SPENDER = '0x55d87b443f4558505f2ae641d795ada32a1321cc';
const EXPLORER = 'https://sepolia.etherscan.io';
const FAUCET = 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia';
// Read straight from Sepolia, not the wallet, so it works whichever network the wallet is on.
const SEPOLIA_RPC = 'https://ethereum-sepolia-rpc.publicnode.com';

const APPROVAL_TOPIC = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';

async function sepolia<T>(method: string, params: unknown[]): Promise<T | null> {
  try {
    const res = await fetch(SEPOLIA_RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    return ((await res.json()) as { result?: T }).result ?? null;
  } catch {
    return null;
  }
}

/**
 * Whether the test approval `approveTx` from `owner` has been revoked since: a zero
 * Approval to the test spender at or after the block the approve was mined in. Works
 * from any point in time, so a phone that paused the page while you were in Telegram
 * still sees it when you come back.
 */
async function revokedSince(approveTx: string, owner: string): Promise<boolean> {
  const receipt = await sepolia<{ blockNumber: string }>('eth_getTransactionReceipt', [approveTx]);
  if (!receipt) return false;
  const topic = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, '0')}`;
  const logs = await sepolia<{ data: string; transactionHash: string }[]>('eth_getLogs', [
    {
      fromBlock: receipt.blockNumber,
      toBlock: 'latest',
      address: SEPOLIA_USDC,
      topics: [APPROVAL_TOPIC, topic(owner), topic(TEST_SPENDER)],
    },
  ]);
  return (logs ?? []).some((log) => log.transactionHash !== approveTx && /^0x0*$/.test(log.data));
}

/** approve(TEST_SPENDER, amount) calldata: unlimited for the test, zero to revoke. */
function approveData(unlimited: boolean): string {
  const spender = TEST_SPENDER.slice(2).padStart(64, '0');
  return `0x095ea7b3${spender}${(unlimited ? 'f' : '0').repeat(64)}`;
}

type Step = 'idle' | 'sending' | 'sent' | 'revoking' | 'revoked';

export default function TryGuardianPage() {
  const [account, setAccount] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('idle');
  const [txHash, setTxHash] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revokedElsewhere, setRevokedElsewhere] = useState(false);

  // While the test approval is out, watch for it being revoked from Telegram (or anywhere):
  // every 5s, and straight away when you come back to the tab.
  useEffect(() => {
    if (step !== 'sent' || !account || !txHash) return;
    const check = async () => {
      if (await revokedSince(txHash, account)) {
        setRevokedElsewhere(true);
        setStep('revoked');
      }
    };
    const onVisible = () => document.visibilityState === 'visible' && void check();
    const timer = setInterval(check, 5000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [step, account, txHash]);

  async function connect() {
    setNotice(null);
    if (!window.ethereum) {
      setNotice('No browser wallet found. Open this page in MetaMask, Rabby or your wallet app’s browser.');
      return;
    }
    try {
      const accounts = (await window.ethereum.request({ method: 'eth_requestAccounts' })) as string[];
      setAccount(accounts[0] ?? null);
    } catch {
      setNotice('Wallet connection was cancelled.');
    }
  }

  async function send(unlimited: boolean) {
    if (!account || !window.ethereum) return;
    setNotice(null);
    setRevokedElsewhere(false);
    setStep(unlimited ? 'sending' : 'revoking');
    try {
      const onSepolia = async () =>
        ((await window.ethereum!.request({ method: 'eth_chainId' })) as string).toLowerCase() === SEPOLIA_CHAIN_ID;
      // Some phone wallets never answer a switch request, so only ask when needed and stop
      // waiting after 20s. ponytail: fixed timeout, tune if a wallet needs longer.
      if (!(await onSepolia())) {
        await Promise.race([
          switchWalletToChain('sepolia'),
          new Promise((resolve) => setTimeout(resolve, 20_000)),
        ]);
      }
      if (!(await onSepolia())) {
        setNotice('Switch your wallet to the Sepolia test network, then try again.');
        setStep(unlimited ? 'idle' : 'sent');
        return;
      }
      const hash = (await window.ethereum.request({
        method: 'eth_sendTransaction',
        // Fixed gas so wallets that stall on gas estimation still prompt. Sepolia USDC's
        // approve measured ~140k (Dec 23), so 200k leaves headroom; raise it if the token changes.
        params: [{ from: account, to: SEPOLIA_USDC, data: approveData(unlimited), value: '0x0', gas: '0x30d40' }],
      })) as string;
      setTxHash(hash);
      setStep(unlimited ? 'sent' : 'revoked');
    } catch (err) {
      const { message = '', code } = err as { message?: string; code?: number };
      setNotice(
        /insufficient funds/i.test(message)
          ? 'This wallet has no Sepolia ETH for gas. Get some free from the faucet above, then try again.'
          : code === 4001
            ? 'You cancelled it in your wallet.'
            : `The transaction was not sent. Your wallet said: ${message || 'no reason given'}`
      );
      setStep(unlimited ? 'idle' : 'sent');
    }
  }

  const button =
    'inline-flex items-center justify-center rounded-full px-5 py-3 text-sm font-medium disabled:opacity-50';

  return (
    <main className="min-h-screen bg-[#090a0d] px-5 py-10 text-white sm:px-8 lg:px-10">
      <div className="mx-auto max-w-2xl">
        <div className="mb-5 flex items-center gap-2 text-[10px] tracking-[0.22em] text-[#8b9eff] uppercase">
          <span className="h-1.5 w-1.5 rounded-full bg-[#8b9eff]" />
          Guardian mode · test it
        </div>
        <h1 className="font-sans text-4xl leading-none tracking-[-0.04em] sm:text-5xl">
          See an alert
          <br />
          <span className="text-white/40">in under a minute.</span>
        </h1>
        <p className="mt-5 text-sm leading-6 text-white/45">
          This sends a risky-looking approval on the <strong className="text-white">Sepolia test network</strong>:
          free test tokens, no real funds. If the wallet is watched by guardian mode, the Tutela bot alerts you
          in Telegram. Then revoke it with one click.
        </p>

        <div className="mt-8 rounded-2xl border border-[#ffb15c]/30 bg-[#ffb15c]/[0.06] p-5 text-xs leading-5 text-white/60">
          Testnet only. This page only ever sends on Sepolia, to Sepolia test USDC. Never sign an approval like this
          on a real network for a site you don&apos;t trust: this is exactly what Tutela warns you about.
        </div>

        <ol className="mt-8 space-y-6">
          <li className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6">
            <p className="text-sm font-medium">1. Watch your wallet in the bot</p>
            <p className="mt-2 text-xs leading-5 text-white/45">
              In{' '}
              <a href="https://t.me/tutela_alert_bot" target="_blank" rel="noreferrer" className="text-white underline-offset-2 hover:underline">
                @tutela_alert_bot
              </a>
              , send /guardian if you haven&apos;t yet, then /watch, paste your wallet address and tap{' '}
              <strong className="text-white">sepolia</strong>.
            </p>
          </li>

          <li className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6">
            <p className="text-sm font-medium">2. Connect the same wallet</p>
            <p className="mt-2 text-xs leading-5 text-white/45">
              You need a little Sepolia ETH for gas.{' '}
              <a href={FAUCET} target="_blank" rel="noreferrer" className="text-white underline-offset-2 hover:underline">
                Get some free
              </a>
              .
            </p>
            <div className="mt-4">
              {account ? (
                <p className="font-mono text-xs break-all text-[#6dce9a]">Connected: {account}</p>
              ) : (
                <button type="button" onClick={connect} className={`${button} bg-white text-black`}>
                  Connect wallet
                </button>
              )}
            </div>
          </li>

          <li className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6">
            <p className="text-sm font-medium">3. Send the test approval</p>
            <p className="mt-2 text-xs leading-5 text-white/45">
              An unlimited Sepolia USDC approval to an unknown address. Tutela scores it as risky.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => send(true)}
                disabled={!account || step === 'sending' || step === 'revoking'}
                className={`${button} bg-[#2457ff] text-white`}
              >
                {step === 'sending' ? 'Confirm in your wallet…' : 'Send test approval'}
              </button>
              {(step === 'sent' || step === 'revoking') && (
                <button
                  type="button"
                  onClick={() => send(false)}
                  disabled={step === 'revoking'}
                  className={`${button} border border-white/15 text-white/80`}
                >
                  {step === 'revoking' ? 'Confirm in your wallet…' : 'Revoke it'}
                </button>
              )}
            </div>
            {step === 'sent' && (
              <p className="mt-4 text-xs leading-5 text-[#6dce9a]">
                Sent. Watch Telegram: the alert usually arrives within a minute. Then revoke it here.
              </p>
            )}
            {step === 'revoked' && (
              <p className="mt-4 text-xs leading-5 text-[#6dce9a]">
                {revokedElsewhere ? 'Revoked from Telegram. You’re all cleaned up.' : 'Revoke sent. You’re all cleaned up.'}
              </p>
            )}
            {txHash && (
              <a
                href={`${EXPLORER}/tx/${txHash}`}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-block text-xs text-white/50 underline-offset-2 hover:underline"
              >
                View on Etherscan
              </a>
            )}
          </li>
        </ol>

        {notice && <p className="mt-6 text-sm text-[#ffb15c]">{notice}</p>}

        <p className="mt-10 text-xs text-white/40">
          <Link href="/guardian" className="underline-offset-2 hover:underline">
            See live guardian usage →
          </Link>
        </p>
      </div>
    </main>
  );
}
