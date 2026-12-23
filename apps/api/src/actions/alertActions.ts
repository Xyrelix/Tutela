// What a user can do about an alert: revoke the approval, look at the transaction,
// or stop watching the wallet. Guardian alerts leave the enclave as plain text, so
// they carry a /start link back to the bot, which answers with these buttons.
import { Markup } from 'telegraf';
import { prisma } from '../db/client';
import { chatKey } from '../t3/guardianBot';

const WEB_URL = process.env.WEB_URL ?? 'https://tutela-guard.vercel.app';
const BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME ?? 'tutela_alert_bot';
const EXPLORERS: Record<string, string> = {
  ethereum: 'https://etherscan.io',
  base: 'https://basescan.org',
  sepolia: 'https://sepolia.etherscan.io',
  'base-sepolia': 'https://sepolia.basescan.org',
  'arc-mainnet': 'https://explorer.arc.io',
};

export interface ActionableAlert {
  id: string;
  type: string;
  message: string;
  spender: string | null;
  walletId: string;
  wallet: { address: string; chain: string; user: { t3Did: string | null } };
}

export function alertText(alert: ActionableAlert): string {
  const { address, chain } = alert.wallet;
  const what = alert.type === 'drainer_contract' ? 'Likely drainer approval' : 'Risky approval';
  return `⚠️ ${what} on ${address.slice(0, 6)}…${address.slice(-4)} (${chain})\n\n${alert.message}`;
}

/**
 * What leaves the enclave for a guardian user: no wallet, chain, token, reasoning or
 * severity, so the T3 call, Telegram and a lock-screen preview learn nothing. The
 * details and buttons come from the bot only after it checks the alert is this chat's.
 */
export function guardianAlertText(alertId: string): string {
  return (
    '⚠️ Tutela: a risky approval was spotted on one of your watched wallets.\n\n' +
    `Tap for details and what you can do: https://t.me/${BOT_USERNAME}?start=a-${alertId}`
  );
}

// ponytail: the alert doesn't store its token or tx, so take the latest approval and scan
// for this wallet and spender; add tokenAddress/txHash to Alert if that ever picks the wrong one.
export function latestApproval(alert: ActionableAlert) {
  if (!alert.spender) return Promise.resolve(null);
  return prisma.approval.findFirst({
    where: { walletId: alert.walletId, spender: alert.spender },
    orderBy: { detectedAt: 'desc' },
  });
}

export async function alertActions(alert: ActionableAlert) {
  const { chain } = alert.wallet;
  const spender = alert.spender ?? undefined;
  const [approval, scan] = spender
    ? await Promise.all([
        latestApproval(alert),
        prisma.scan.findFirst({ where: { walletId: alert.walletId, spender }, orderBy: { createdAt: 'desc' } }),
      ])
    : [null, null];

  const rows = [];
  if (approval?.status === 'revoked' && approval.revokeTxHash && EXPLORERS[chain]) {
    rows.push([Markup.button.url('✅ Already revoked: view the revoke', `${EXPLORERS[chain]}/tx/${approval.revokeTxHash}`)]);
  } else if (approval && spender) {
    const query = new URLSearchParams({ chain, token: approval.tokenAddress, spender });
    rows.push([Markup.button.url('🔓 Revoke this approval', `${WEB_URL}/revoke?${query}`)]);
    // After revoking on /revoke, this re-sends the alert with the revoke in place of this button.
    rows.push([Markup.button.callback('🔄 Check status', `s:${alert.id}`)]);
  }
  if (scan?.txHash && EXPLORERS[chain]) {
    rows.push([Markup.button.url('🔍 View the transaction', `${EXPLORERS[chain]}/tx/${scan.txHash}`)]);
  }
  // The u: button handler is guardian-only and checks the wallet belongs to this chat.
  if (alert.wallet.user.t3Did) {
    rows.push([Markup.button.callback('🙈 Stop watching this wallet', `u:${alert.walletId}`)]);
  }
  return Markup.inlineKeyboard(rows);
}

/** The alert, only if it was raised for the user behind this chat. */
export async function findAlertForChat(alertId: string, chatId: number) {
  const alert = await prisma.alert.findUnique({
    where: { id: alertId },
    include: { wallet: { include: { user: true } } },
  });
  const user = alert?.wallet.user;
  if (!user || (user.telegramChatKey !== chatKey(chatId) && user.telegramChatId !== String(chatId))) return null;
  return alert;
}
