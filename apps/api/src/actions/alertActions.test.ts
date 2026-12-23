import { alertActions, findAlertForChat } from './alertActions';
import { prisma } from '../db/client';
import { chatKey } from '../t3/guardianBot';

jest.mock('../db/client', () => ({
  prisma: { alert: { findUnique: jest.fn() }, approval: { findFirst: jest.fn() }, scan: { findFirst: jest.fn() } },
}));

process.env.JWT_SECRET = 'test-secret';

const db = prisma as unknown as Record<'alert' | 'approval' | 'scan', Record<string, jest.Mock>>;
const SPENDER = '0x55d87b443f4558505f2ae641d795ada32a1321cc';
const TOKEN = '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238';

function alert(user: object) {
  return {
    id: 'a1', type: 'risky_approval', message: 'risky', spender: SPENDER, walletId: 'w1',
    wallet: { address: '0xabc', chain: 'sepolia', user: { t3Did: null, telegramChatKey: null, telegramChatId: null, ...user } },
  };
}

beforeEach(() => jest.clearAllMocks());

describe('findAlertForChat', () => {
  it('returns the alert to the guardian chat it belongs to', async () => {
    db.alert.findUnique.mockResolvedValue(alert({ telegramChatKey: chatKey(42) }));
    expect(await findAlertForChat('a1', 42)).not.toBeNull();
  });

  it('returns the alert to the linked classic chat', async () => {
    db.alert.findUnique.mockResolvedValue(alert({ telegramChatId: '42' }));
    expect(await findAlertForChat('a1', 42)).not.toBeNull();
  });

  it("refuses someone else's alert", async () => {
    db.alert.findUnique.mockResolvedValue(alert({ telegramChatKey: chatKey(42), telegramChatId: '42' }));
    expect(await findAlertForChat('a1', 7)).toBeNull();
  });

  it('refuses an unknown alert', async () => {
    db.alert.findUnique.mockResolvedValue(null);
    expect(await findAlertForChat('nope', 42)).toBeNull();
  });
});

describe('alertActions', () => {
  it('offers revoke, the transaction and unwatch to guardian users', async () => {
    db.approval.findFirst.mockResolvedValue({ tokenAddress: TOKEN });
    db.scan.findFirst.mockResolvedValue({ txHash: '0xtx' });
    const buttons = (await alertActions(alert({ t3Did: 'did:a' }))).reply_markup.inline_keyboard.flat();
    expect(buttons).toEqual([
      expect.objectContaining({ url: expect.stringMatching(new RegExp(`/revoke\\?chain=sepolia&token=${TOKEN}&spender=${SPENDER}$`)) }),
      expect.objectContaining({ callback_data: 's:a1' }),
      expect.objectContaining({ url: 'https://sepolia.etherscan.io/tx/0xtx' }),
      expect.objectContaining({ callback_data: 'u:w1' }),
    ]);
  });

  it('shows the revoke instead of the revoke button once the approval is revoked', async () => {
    db.approval.findFirst.mockResolvedValue({ tokenAddress: TOKEN, status: 'revoked', revokeTxHash: '0xrev' });
    db.scan.findFirst.mockResolvedValue(null);
    const buttons = (await alertActions(alert({}))).reply_markup.inline_keyboard.flat();
    expect(buttons).toEqual([expect.objectContaining({ url: 'https://sepolia.etherscan.io/tx/0xrev' })]);
  });

  it('leaves out unwatch for classic users', async () => {
    db.approval.findFirst.mockResolvedValue({ tokenAddress: TOKEN });
    db.scan.findFirst.mockResolvedValue(null);
    const buttons = (await alertActions(alert({}))).reply_markup.inline_keyboard.flat();
    expect(buttons.map((b) => b.text)).toEqual(['🔓 Revoke this approval', '🔄 Check status']);
  });
});
