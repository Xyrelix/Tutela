import { Telegraf } from 'telegraf';
import { randomInt } from 'crypto';
import { prisma } from '../db/client';
import { beginGuardianFromDashboard } from '../t3/guardianBot';
import { alertActions, alertText, findAlertForChat, latestApproval } from './alertActions';

export const telegramBot = process.env.TELEGRAM_BOT_TOKEN
  ? new Telegraf(process.env.TELEGRAM_BOT_TOKEN)
  : null;

const LINK_CODE_TTL_MS = 10 * 60 * 1000;

export interface TelegramLinkCode {
  code: string;
  expiresAt: Date;
  botUsername?: string;
}

export async function generateTelegramLinkCode(userId: string): Promise<TelegramLinkCode> {
  const code = randomInt(100000, 999999).toString();
  const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MS);

  await prisma.user.update({
    where: { id: userId },
    data: { telegramLinkCode: code, telegramLinkCodeExpiresAt: expiresAt },
  });

  return { code, expiresAt, botUsername: process.env.TELEGRAM_BOT_USERNAME };
}

export function startTelegramBot(): void {
  if (!telegramBot) {
    return;
  }

  telegramBot.start(async (ctx) => {
    const code = ctx.startPayload;
    if (!code) {
      await ctx.reply(
        'Welcome to Tutela. Send /guardian to get private wallet risk alerts here, sealed in a ' +
          'Terminal 3 enclave. Already have a dashboard account? Send /start followed by its linking code.'
      );
      return;
    }
    // "What you can do" link from an alert: a-<alertId>.
    if (code.startsWith('a-')) {
      const alert = await findAlertForChat(code.slice(2), ctx.chat.id);
      if (!alert) return void (await ctx.reply('That alert is not available in this chat.'));
      await ctx.reply(`${alertText(alert)}\n\nWhat would you like to do?`, await alertActions(alert));
      return;
    }
    if (code.startsWith('guardian-')) {
      await ctx.reply(await beginGuardianFromDashboard(ctx.chat.id, code.slice('guardian-'.length)));
      return;
    }

    const user = await prisma.user.findFirst({
      where: { telegramLinkCode: code, telegramLinkCodeExpiresAt: { gt: new Date() } },
    });

    if (!user) {
      await ctx.reply('That code is invalid or has expired. Generate a new one from the dashboard.');
      return;
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        telegramChatId: ctx.chat.id.toString(),
        telegramLinkCode: null,
        telegramLinkCodeExpiresAt: null,
      },
    });

    await ctx.reply('Your Telegram is linked to Tutela. You will receive risk alerts here.');
  });

  // "Check status" under an alert: s:<alertId>. Revoked → a fresh alert with the revoke link.
  telegramBot.action(/^s:(\w+)$/, async (ctx) => {
    const alert = await findAlertForChat(ctx.match[1], ctx.chat!.id);
    if (!alert) return void (await ctx.answerCbQuery('That alert is not available in this chat.'));
    if ((await latestApproval(alert))?.status !== 'revoked') {
      return void (await ctx.answerCbQuery('Not revoked yet. It shows up about a minute after the revoke confirms.', { show_alert: true }));
    }
    await ctx.answerCbQuery();
    await ctx.reply(`${alertText(alert)}\n\n✅ This approval has been revoked.`, await alertActions(alert));
  });

  // A failing /start handler must not take the API down with it.
  telegramBot.catch((err) => console.error('[telegram] update handler failed', err));

  launchWithRetry(telegramBot);
  process.once('SIGINT', () => telegramBot.stop('SIGINT'));
  process.once('SIGTERM', () => telegramBot.stop('SIGTERM'));
}

// launch() rejects when Telegram refuses polling, e.g. 409 Conflict while the previous
// deploy is still polling the same bot. Unhandled, that rejection crashed the whole API.
export function launchWithRetry(bot: Telegraf, delayMs = 30_000): void {
  bot.launch().catch((err) => {
    console.error(`[telegram] bot launch failed; retrying in ${delayMs / 1000}s`, err);
    setTimeout(() => launchWithRetry(bot, delayMs), delayMs);
  });
}
