import { prisma } from '../db/client';
import { isPro } from '../lib/plans';
import { isGuardianConfigured, sendGuardianAlert } from '../t3/guardian';
import { telegramBot } from './telegramBot';

export async function sendTelegramAlert(chatId: string, message: string): Promise<void> {
  if (!telegramBot) {
    return;
  }
  await telegramBot.telegram.sendMessage(chatId, message);
}

export async function dispatchAlert(alertId: string): Promise<void> {
  const alert = await prisma.alert.findUnique({
    where: { id: alertId },
    include: { wallet: { include: { user: true } } },
  });
  if (!alert) {
    return;
  }

  const { user } = alert.wallet;
  // Guardian users: the chat id is sealed in T3, so the enclave sends it. Free for all during the hackathon.
  try {
    if (user.t3Did && isGuardianConfigured()) {
      await sendGuardianAlert(user.t3Did, alert.message);
    } else if (user.telegramChatId && isPro(user.plan)) {
      await sendTelegramAlert(user.telegramChatId, alert.message);
    }
  } catch (err) {
    console.error(`[alerts] Telegram delivery for alert ${alert.id} failed:`, err);
  }

  await prisma.alert.update({ where: { id: alert.id }, data: { sent: true } });
}
