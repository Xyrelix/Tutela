// Telegram commands for guardian mode. Sign-up happens entirely in chat: the user
// proves an email with a Terminal 3 code, their chat id is sealed in the enclave,
// and Tutela keeps only a keyed hash of it (to recognise the chat) plus their DID.
import { createHmac } from 'crypto';
import { Markup, type Telegraf } from 'telegraf';
import { prisma } from '../db/client';
import { getWalletLimit } from '../lib/plans';
import { SUPPORTED_CHAINS } from '../monitoring/webhook';
import { syncWatchedOwnersInBackground } from '../monitoring/watchedOwners';
import { enrollGuardian, forgetGuardian, isGuardianConfigured, signInWithEmail } from './guardian';

// T3 codes expire after ~60s; give the reply a little slack.
const OTP_WAIT_MS = 90_000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_ATTEMPTS = 3;

/** T3 refused the code (expired or wrong): worth sending a fresh one. Our own reply timeout is not. */
export function isRetryableOtpError(message: string): boolean {
  return /otp|code/i.test(message) && message !== 'otp_timeout';
}

/** Keyed hash of a chat id. Without the server secret it can't be turned back into the id. */
export function chatKey(chatId: number | string, secret = process.env.JWT_SECRET ?? ''): string {
  if (!secret) throw new Error('JWT_SECRET is required to key guardian chat hashes');
  return createHmac('sha256', secret).update(`guardian-chat:${chatId}`).digest('hex');
}

/** `/watch <address> [chain]` → the wallet to add, or a message explaining what's wrong. */
export function parseWatch(text: string): { address: string; chain: string } | string {
  const [, address, chain = 'sepolia'] = text.trim().split(/\s+/);
  if (!address || !/^0x[a-fA-F0-9]{40}$/.test(address)) {
    return 'Usage: /watch <wallet address> [chain]\nExample: /watch 0xAbC…123 base-sepolia';
  }
  if (!SUPPORTED_CHAINS.includes(chain)) {
    return `Unsupported chain "${chain}". Supported: ${SUPPORTED_CHAINS.join(', ')}`;
  }
  return { address: address.toLowerCase(), chain };
}

type Flow = {
  mode: 'enroll' | 'forget';
  step: 'email' | 'code';
  submitCode?: (code: string) => void;
  // Set when the sign-up was opened from a dashboard account's Settings page.
  dashboardUserId?: string;
};
// ponytail: in-memory, so a deploy mid-sign-up drops the flow; the user just runs /guardian again.
const flows = new Map<number, Flow>();

const guardianUser = (chatId: number) => prisma.user.findUnique({ where: { telegramChatKey: chatKey(chatId) } });

/**
 * Record that this chat's guardian identity is `t3Did`. When the sign-up started from a
 * dashboard account (`dashboardUserId`), guardian mode is attached to that account, so its
 * wallets get the enclave alerts; a separate Telegram-only account for the same identity
 * is folded into it.
 */
export async function linkAccount(chatId: number, t3Did: string, dashboardUserId?: string): Promise<void> {
  const key = chatKey(chatId);
  await prisma.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { t3Did } });
    const target = dashboardUserId ? await tx.user.findUnique({ where: { id: dashboardUserId } }) : null;

    if (target && existing && existing.id !== target.id) {
      if (existing.walletAddress) {
        // Another dashboard account had this identity: it moves to the one that asked.
        await tx.user.update({ where: { id: existing.id }, data: { t3Did: null, telegramChatKey: null, guardianSince: null } });
      } else {
        // A Telegram-only guardian account: bring its wallets over, then drop it.
        const have = await tx.wallet.findMany({ where: { userId: target.id }, select: { address: true, chain: true } });
        const seen = new Set(have.map((w) => `${w.address.toLowerCase()}:${w.chain}`));
        const theirs = await tx.wallet.findMany({ where: { userId: existing.id } });
        const moving = theirs.filter((w) => !seen.has(`${w.address.toLowerCase()}:${w.chain}`)).map((w) => w.id);
        await tx.wallet.updateMany({ where: { id: { in: moving } }, data: { userId: target.id } });
        await tx.user.delete({ where: { id: existing.id } });
      }
    }

    // A chat belongs to one guardian account at a time.
    const owner = target ?? existing;
    await tx.user.updateMany({
      where: { telegramChatKey: key, ...(owner ? { NOT: { id: owner.id } } : {}) },
      data: { telegramChatKey: null },
    });

    if (target) {
      await tx.user.update({
        where: { id: target.id },
        data: { t3Did, telegramChatKey: key, telegramChatId: null, guardianSince: target.guardianSince ?? new Date() },
      });
      return;
    }
    if (existing) {
      await tx.user.update({ where: { id: existing.id }, data: { telegramChatKey: key } });
      return;
    }
    // A dashboard user who linked this chat the old way: move the link into the enclave.
    const legacy = await tx.user.findFirst({ where: { telegramChatId: String(chatId) } });
    if (legacy) {
      await tx.user.update({ where: { id: legacy.id }, data: { t3Did, telegramChatKey: key, telegramChatId: null, guardianSince: new Date() } });
    } else {
      await tx.user.create({ data: { t3Did, telegramChatKey: key, guardianSince: new Date() } });
    }
  });
}

async function unlinkAccount(t3Did: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { t3Did } });
  if (!user) return;
  if (user.walletAddress) {
    // A dashboard account outlives guardian mode.
    await prisma.user.update({ where: { id: user.id }, data: { t3Did: null, telegramChatKey: null, guardianSince: null } });
  } else {
    await prisma.user.delete({ where: { id: user.id } }); // wallets cascade
    syncWatchedOwnersInBackground();
  }
}

async function runFlow(bot: Telegraf, chatId: number, firstName: string, flow: Flow, email: string): Promise<void> {
  const say = (text: string) => bot.telegram.sendMessage(chatId, text).catch(() => undefined);
  const getOtpCode = () =>
    new Promise<string>((resolve, reject) => {
      flow.step = 'code';
      flow.submitCode = resolve;
      void say('Terminal 3 has emailed you a code. Reply with it here right away: it expires in about 60 seconds.');
      setTimeout(() => reject(new Error('otp_timeout')), OTP_WAIT_MS);
    });

  try {
    let user: Awaited<ReturnType<typeof signInWithEmail>> | undefined;
    // Codes live ~60s, which is tight via email + Telegram: on expiry, send a fresh one.
    for (let attempt = 1; !user; attempt++) {
      try {
        user = await signInWithEmail(email, getOtpCode);
      } catch (err) {
        const message = (err as Error).message;
        if (attempt >= OTP_ATTEMPTS || !isRetryableOtpError(message)) throw err;
        flow.submitCode = undefined;
        await say(`That code ${/expired/i.test(message) ? 'expired' : 'was not accepted'}. Sending a new one (try ${attempt + 1} of ${OTP_ATTEMPTS})…`);
      }
    }
    if (flow.mode === 'enroll') {
      await say('Verified. Sealing your chat in the enclave…');
      await enrollGuardian(user, String(chatId), firstName);
      await linkAccount(chatId, user.did, flow.dashboardUserId);
      await say(
        'Guardian mode is on. Your chat id now lives only inside a Terminal 3 enclave; Tutela keeps no copy.\n\n' +
          'Add a wallet to watch: /watch <address> [chain]\nSee your wallets: /wallets\nTurn it off: /forget'
      );
    } else {
      await forgetGuardian(user);
      await unlinkAccount(user.did);
      await say('Done. Your sealed chat id was deleted from the enclave and your guardian wallets were removed.');
    }
  } catch (err) {
    const message = (err as Error).message;
    console.error(`[guardian] ${flow.mode} failed:`, message);
    await say(
      message === 'otp_timeout'
        ? 'No code arrived here in time. Send /guardian to start again.'
        : isRetryableOtpError(message)
          ? 'The code still did not work after a few tries. Send /guardian to start again with your inbox open.'
          : 'Something went wrong talking to Terminal 3. Please try again in a minute.'
    );
  } finally {
    flows.delete(chatId);
  }
}

// The web page that sends a Sepolia test approval, so a new user can see an alert right away.
const TRY_URL = `${process.env.WEB_URL ?? 'https://tutela-guard.vercel.app'}/guardian/try`;

// Chats that sent a bare /watch and owe us an address next.
// ponytail: in-memory like `flows`; a deploy in between just means sending /watch again.
const awaitingAddress = new Set<number>();

/** Add a wallet to a guardian user's watch list; returns the reply to send. */
async function addWatch(user: { id: string; plan: string }, address: string, chain: string): Promise<string> {
  const wallets = await prisma.wallet.findMany({ where: { userId: user.id } });
  if (wallets.some((w) => w.address.toLowerCase() === address && w.chain === chain)) {
    return 'Already watching that wallet.';
  }
  const limit = getWalletLimit(user.plan);
  if (limit !== null && wallets.length >= limit) {
    return `You can watch up to ${limit} wallets. Remove one with /unwatch.`;
  }
  await prisma.wallet.create({ data: { address, chain, userId: user.id } });
  // Alchemy only delivers events for owners in its filter.
  syncWatchedOwnersInBackground();
  const watching = `Watching ${address} on ${chain}. Risky approvals will be reported here.`;
  return chain === 'sepolia'
    ? `${watching}\n\nWant to see an alert now? Send a free test approval: ${TRY_URL}`
    : watching;
}

const chainButtons = (address: string) =>
  Markup.inlineKeyboard(
    SUPPORTED_CHAINS.map((chain) => Markup.button.callback(chain, `w:${chain}:${address}`)),
    { columns: 2 }
  );

const GUARDIAN_INTRO =
  'Guardian mode sends wallet risk alerts here while keeping the link between your wallets and this chat ' +
  'sealed inside a Terminal 3 enclave.\n\nOpen your email inbox first, then send your email address here. ' +
  'Terminal 3 will email you a 6-digit code that expires in about 60 seconds (Tutela never stores your email). ' +
  '/cancel to stop.';

/**
 * `/start guardian-<code>` from a dashboard account's Settings page: start the guardian
 * sign-up for that account, so its wallets get the alerts. Returns the reply to send.
 */
export async function beginGuardianFromDashboard(chatId: number, code: string): Promise<string> {
  if (!isGuardianConfigured()) return 'Guardian mode is not available right now.';
  const user = await prisma.user.findFirst({
    where: { telegramLinkCode: code, telegramLinkCodeExpiresAt: { gt: new Date() } },
  });
  if (!user) return 'That link is invalid or has expired. Open it again from Settings on the Tutela dashboard.';
  await prisma.user.update({ where: { id: user.id }, data: { telegramLinkCode: null, telegramLinkCodeExpiresAt: null } });
  flows.set(chatId, { mode: 'enroll', step: 'email', dashboardUserId: user.id });
  return `${GUARDIAN_INTRO}\n\nThis turns on guardian mode for your dashboard account and its wallets.`;
}

export function registerGuardianCommands(bot: Telegraf): void {
  const unavailable = 'Guardian mode is not available right now.';

  bot.command('guardian', async (ctx) => {
    if (!isGuardianConfigured()) return void (await ctx.reply(unavailable));
    flows.set(ctx.chat.id, { mode: 'enroll', step: 'email' });
    await ctx.reply(GUARDIAN_INTRO);
  });

  bot.command('forget', async (ctx) => {
    if (!isGuardianConfigured()) return void (await ctx.reply(unavailable));
    if (!(await guardianUser(ctx.chat.id))) return void (await ctx.reply('Guardian mode is not on for this chat.'));
    flows.set(ctx.chat.id, { mode: 'forget', step: 'email' });
    await ctx.reply('To delete your sealed chat id, confirm with the email you signed up with. /cancel to stop.');
  });

  bot.command('cancel', async (ctx) => {
    flows.delete(ctx.chat.id);
    awaitingAddress.delete(ctx.chat.id);
    await ctx.reply('Cancelled.');
  });

  bot.command('watch', async (ctx) => {
    const user = await guardianUser(ctx.chat.id);
    if (!user) return void (await ctx.reply('Turn on guardian mode first: /guardian'));
    // Bare /watch (as sent from the command menu): ask for the address, then the chain.
    if (ctx.message.text.trim().split(/\s+/).length === 1) {
      awaitingAddress.add(ctx.chat.id);
      return void (await ctx.reply(
        'Send the wallet address to watch. /cancel to stop.',
        Markup.forceReply().placeholder('0x… wallet address')
      ));
    }
    const parsed = parseWatch(ctx.message.text);
    if (typeof parsed === 'string') return void (await ctx.reply(parsed));
    await ctx.reply(await addWatch(user, parsed.address, parsed.chain));
  });

  // A chain button under "Which chain is it on?": w:<chain>:<address>.
  bot.action(/^w:([a-z-]+):(0x[0-9a-f]{40})$/, async (ctx) => {
    const [, chain, address] = ctx.match;
    await ctx.answerCbQuery();
    const user = await guardianUser(ctx.chat!.id);
    if (!user) return void (await ctx.reply('Turn on guardian mode first: /guardian'));
    if (!SUPPORTED_CHAINS.includes(chain)) return void (await ctx.reply(`Unsupported chain "${chain}".`));
    await ctx.editMessageText(await addWatch(user, address, chain));
  });

  bot.command('unwatch', async (ctx) => {
    const user = await guardianUser(ctx.chat.id);
    if (!user) return void (await ctx.reply('Guardian mode is not on for this chat.'));
    const address = ctx.message.text.trim().split(/\s+/)[1]?.toLowerCase();
    if (!address) {
      // Bare /unwatch: one button per watched wallet.
      const wallets = await prisma.wallet.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } });
      if (!wallets.length) return void (await ctx.reply('You are not watching any wallets. Add one: /watch'));
      return void (await ctx.reply(
        'Which wallet should I stop watching?',
        Markup.inlineKeyboard(
          wallets.map((w) => [Markup.button.callback(`${w.address.slice(0, 6)}…${w.address.slice(-4)} (${w.chain})`, `u:${w.id}`)])
        )
      ));
    }
    const { count } = await prisma.wallet.deleteMany({
      where: { userId: user.id, address: { equals: address, mode: 'insensitive' } },
    });
    if (count) syncWatchedOwnersInBackground();
    await ctx.reply(count ? `Stopped watching ${address}.` : 'You are not watching that wallet.');
  });

  // A wallet button under "Which wallet should I stop watching?": u:<walletId>.
  bot.action(/^u:(\w+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const user = await guardianUser(ctx.chat!.id);
    if (!user) return void (await ctx.reply('Guardian mode is not on for this chat.'));
    // Scoped to this user, so a forged button can't remove someone else's wallet.
    const wallet = await prisma.wallet.findFirst({ where: { id: ctx.match[1], userId: user.id } });
    if (!wallet) return void (await ctx.editMessageText('That wallet is no longer on your list.'));
    await prisma.wallet.delete({ where: { id: wallet.id } });
    syncWatchedOwnersInBackground();
    await ctx.editMessageText(`Stopped watching ${wallet.address} (${wallet.chain}).`);
  });

  bot.command('wallets', async (ctx) => {
    const user = await guardianUser(ctx.chat.id);
    if (!user) return void (await ctx.reply('Turn on guardian mode first: /guardian'));
    const wallets = await prisma.wallet.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } });
    await ctx.reply(
      wallets.length
        ? `Watching:\n${wallets.map((w) => `• ${w.address} (${w.chain})`).join('\n')}`
        : 'No wallets yet. Add one: /watch <address> [chain]'
    );
  });

  // Replies during a sign-up: the email, then the code. Everything else passes through.
  bot.on('text', async (ctx, next) => {
    const text = ctx.message.text.trim();
    if (awaitingAddress.has(ctx.chat.id) && !text.startsWith('/')) {
      // The reply to a bare /watch: an address, optionally followed by a chain.
      const parsed = parseWatch(`/watch ${text}`);
      if (typeof parsed === 'string') {
        const reason = parsed.startsWith('Unsupported') ? parsed : 'That is not a wallet address (0x followed by 40 characters).';
        return void (await ctx.reply(`${reason} Try again, or /cancel.`));
      }
      awaitingAddress.delete(ctx.chat.id);
      const user = await guardianUser(ctx.chat.id);
      if (!user) return void (await ctx.reply('Turn on guardian mode first: /guardian'));
      if (/\s/.test(text)) return void (await ctx.reply(await addWatch(user, parsed.address, parsed.chain)));
      return void (await ctx.reply('Which chain is it on?', chainButtons(parsed.address)));
    }

    const flow = flows.get(ctx.chat.id);
    if (!flow) return next();

    if (flow.step === 'email') {
      if (!EMAIL_RE.test(text)) return void (await ctx.reply('That does not look like an email address. Try again, or /cancel.'));
      flow.step = 'code';
      await ctx.reply('Asking Terminal 3 to send your code…');
      // Not awaited: the code arrives as a later message, which this handler must be free to receive.
      void runFlow(bot as Telegraf, ctx.chat.id, ctx.from.first_name ?? '', flow, text);
      return;
    }
    if (!flow.submitCode) return void (await ctx.reply('Your code is on its way. Give it a few seconds.'));
    if (!/^\d{4,8}$/.test(text)) return void (await ctx.reply('Send just the digits of the code.'));
    flow.submitCode(text);
  });

  bot.telegram
    .setMyCommands([
      { command: 'guardian', description: 'Private wallet alerts, sealed in a T3 enclave' },
      { command: 'watch', description: 'Watch a wallet' },
      { command: 'wallets', description: 'List watched wallets' },
      { command: 'unwatch', description: 'Stop watching a wallet' },
      { command: 'forget', description: 'Turn off guardian mode and delete your sealed data' },
      { command: 'cancel', description: 'Cancel the current step' },
    ])
    .catch((err) => console.error('[guardian] setMyCommands failed', err));
}
