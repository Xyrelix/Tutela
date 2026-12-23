import { prisma } from '../db/client';
import { isPro } from '../lib/plans';
import { isGuardianConfigured, sendGuardianAlert } from '../t3/guardian';
import { alertActions, alertText, guardianAlertText } from './alertActions';
import { telegramBot } from './telegramBot';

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
      // Reveals nothing about the wallet; details and actions are one tap away in the bot.
      await sendGuardianAlert(user.t3Did, guardianAlertText(alert.id));
    } else if (user.telegramChatId && isPro(user.plan) && telegramBot) {
      await telegramBot.telegram.sendMessage(user.telegramChatId, alertText(alert), await alertActions(alert));
    }
  } catch (err) {
    console.error(`[alerts] Telegram delivery for alert ${alert.id} failed:`, err);
  }

  await prisma.alert.update({ where: { id: alert.id }, data: { sent: true } });
}
