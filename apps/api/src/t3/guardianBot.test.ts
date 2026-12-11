import { chatKey, isRetryableOtpError, linkAccount, parseWatch } from './guardianBot';
import { prisma } from '../db/client';

jest.mock('../db/client', () => ({ prisma: {} }));
jest.mock('./guardian', () => ({}));
jest.mock('../monitoring/watchedOwners', () => ({ syncWatchedOwnersInBackground: jest.fn() }));

describe('chatKey', () => {
  it('is stable for a chat and secret, and changes with either', () => {
    expect(chatKey(123456789, 's1')).toBe(chatKey('123456789', 's1'));
    expect(chatKey(123456789, 's1')).not.toBe(chatKey(123456789, 's2'));
    expect(chatKey(123456789, 's1')).not.toBe(chatKey(123456780, 's1'));
    expect(chatKey(1, 's1')).not.toContain('123456789');
  });

  it('refuses to hash without a secret', () => {
    expect(() => chatKey(1, '')).toThrow(/JWT_SECRET/);
  });
});

describe('parseWatch', () => {
  const addr = '0xAbCdEf0123456789abcdef0123456789ABCDEF01';

  it('defaults to sepolia and lowercases the address', () => {
    expect(parseWatch(`/watch ${addr}`)).toEqual({ address: addr.toLowerCase(), chain: 'sepolia' });
    expect(parseWatch(`/watch  ${addr}  base-sepolia `)).toEqual({ address: addr.toLowerCase(), chain: 'base-sepolia' });
  });

  it('explains bad input instead of throwing', () => {
    expect(parseWatch('/watch')).toMatch(/Usage/);
    expect(parseWatch('/watch 0x123')).toMatch(/Usage/);
    expect(parseWatch(`/watch ${addr} dogechain`)).toMatch(/Unsupported chain/);
  });
});

describe('isRetryableOtpError', () => {
  it('retries codes T3 refused, not our own reply timeout or other failures', () => {
    expect(isRetryableOtpError('RPC Error: OTP has expired [68e5]')).toBe(true);
    expect(isRetryableOtpError('RPC Error: invalid code')).toBe(true);
    expect(isRetryableOtpError('otp_timeout')).toBe(false);
    expect(isRetryableOtpError('insufficient credit')).toBe(false);
  });
});

describe('linkAccount', () => {
  type U = { id: string; walletAddress: string | null; t3Did: string | null; telegramChatKey: string | null; telegramChatId: string | null; guardianSince: Date | null };
  type W = { id: string; address: string; chain: string; userId: string };
  let users: U[];
  let wallets: W[];
  const match = (u: U, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, v]) =>
      k === 'NOT' ? !match(u, v as Record<string, unknown>) : (u as Record<string, unknown>)[k] === v
    );
  const tx = {
    user: {
      findUnique: async ({ where }: { where: Record<string, unknown> }) => users.find((u) => match(u, where)) ?? null,
      findFirst: async ({ where }: { where: Record<string, unknown> }) => users.find((u) => match(u, where)) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Partial<U> }) =>
        Object.assign(users.find((u) => u.id === where.id)!, data),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<U> }) =>
        users.filter((u) => match(u, where)).forEach((u) => Object.assign(u, data)),
      create: async ({ data }: { data: Partial<U> }) =>
        users.push({ id: 'new', walletAddress: null, t3Did: null, telegramChatKey: null, telegramChatId: null, guardianSince: null, ...data }),
      delete: async ({ where }: { where: { id: string } }) => {
        users = users.filter((u) => u.id !== where.id);
        wallets = wallets.filter((w) => w.userId !== where.id); // cascade
      },
    },
    wallet: {
      findMany: async ({ where }: { where: { userId: string } }) => wallets.filter((w) => w.userId === where.userId),
      updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: { userId: string } }) =>
        wallets.filter((w) => where.id.in.includes(w.id)).forEach((w) => (w.userId = data.userId)),
    },
  };
  const user = (id: string, extra: Partial<U> = {}): U => ({
    id, walletAddress: null, t3Did: null, telegramChatKey: null, telegramChatId: null, guardianSince: null, ...extra,
  });

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret';
    (prisma as unknown as { $transaction: unknown }).$transaction = (fn: (t: typeof tx) => unknown) => fn(tx);
    wallets = [];
  });

  it('attaches guardian mode to the dashboard account that started the sign-up', async () => {
    users = [user('dash', { walletAddress: '0xme', telegramChatId: '42' })];
    await linkAccount(42, 'did:a', 'dash');
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ t3Did: 'did:a', telegramChatKey: chatKey(42), telegramChatId: null });
    expect(users[0].guardianSince).toBeInstanceOf(Date);
  });

  it('folds a Telegram-only account with the same identity into the dashboard account', async () => {
    users = [user('dash', { walletAddress: '0xme' }), user('tg', { t3Did: 'did:a', telegramChatKey: chatKey(42) })];
    wallets = [
      { id: 'w1', address: '0xAA', chain: 'sepolia', userId: 'dash' },
      { id: 'w2', address: '0xaa', chain: 'sepolia', userId: 'tg' }, // same wallet: not duplicated
      { id: 'w3', address: '0xbb', chain: 'base', userId: 'tg' },
    ];
    await linkAccount(42, 'did:a', 'dash');
    expect(users.map((u) => u.id)).toEqual(['dash']);
    expect(users[0]).toMatchObject({ t3Did: 'did:a', telegramChatKey: chatKey(42) });
    expect(wallets.map((w) => `${w.id}:${w.userId}`).sort()).toEqual(['w1:dash', 'w3:dash']);
  });

  it('without a dashboard account, keeps the existing guardian account or creates one', async () => {
    users = [user('tg', { t3Did: 'did:a' })];
    await linkAccount(42, 'did:a');
    expect(users).toHaveLength(1);
    expect(users[0].telegramChatKey).toBe(chatKey(42));

    users = [];
    await linkAccount(7, 'did:b');
    expect(users[0]).toMatchObject({ id: 'new', t3Did: 'did:b', telegramChatKey: chatKey(7) });
  });
});
