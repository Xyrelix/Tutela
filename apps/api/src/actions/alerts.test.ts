import { dispatchAlert } from './alerts';
import { prisma } from '../db/client';
import { sendGuardianAlert } from '../t3/guardian';
import { telegramBot } from './telegramBot';

jest.mock('../db/client', () => ({
  prisma: {
    alert: { findUnique: jest.fn(), update: jest.fn() },
    approval: { findFirst: jest.fn() },
    scan: { findFirst: jest.fn() },
  },
}));
jest.mock('../t3/guardian', () => ({ isGuardianConfigured: () => true, sendGuardianAlert: jest.fn() }));
jest.mock('./telegramBot', () => ({ telegramBot: { telegram: { sendMessage: jest.fn() } } }));

const db = prisma as unknown as { alert: { findUnique: jest.Mock; update: jest.Mock } };
const sendMessage = telegramBot!.telegram.sendMessage as jest.Mock;
const guardian = sendGuardianAlert as jest.Mock;

function alertFor(user: object) {
  db.alert.findUnique.mockResolvedValue({
    id: 'a1', type: 'risky_approval', message: 'risky', spender: null, walletId: 'w1',
    wallet: { address: '0x52ab38033278ef4ea60664f84b053517f6b3dfb8', chain: 'sepolia', user },
  });
}

beforeEach(() => jest.clearAllMocks());

it('sends guardian users their alert through the enclave, on any plan', async () => {
  alertFor({ t3Did: 'did:t3n:abc', telegramChatId: null, plan: 'free' });
  await dispatchAlert('a1');
  const [did, text] = guardian.mock.calls[0];
  expect(did).toBe('did:t3n:abc');
  // Nothing about the wallet, chain or reasoning leaves through the enclave.
  expect(text).not.toMatch(/0x52ab|dfb8|sepolia|risky$/i);
  expect(text).not.toContain('\nrisky');
  expect(text).toMatch(/https:\/\/t\.me\/\w+\?start=a-a1$/);
  expect(sendMessage).not.toHaveBeenCalled();
  expect(db.alert.update).toHaveBeenCalled();
});

it('still marks the alert sent when the enclave call fails', async () => {
  alertFor({ t3Did: 'did:t3n:abc', plan: 'free' });
  guardian.mockRejectedValueOnce(new Error('enclave down'));
  await dispatchAlert('a1');
  expect(db.alert.update).toHaveBeenCalled();
});

it('keeps the stored-chat-id path for pro users without guardian', async () => {
  alertFor({ t3Did: null, telegramChatId: '42', plan: 'pro' });
  await dispatchAlert('a1');
  expect(sendMessage).toHaveBeenCalledWith('42', expect.stringContaining('risky'), expect.objectContaining({ reply_markup: expect.anything() }));
  expect(guardian).not.toHaveBeenCalled();
});

it('sends nothing to free users without guardian', async () => {
  alertFor({ t3Did: null, telegramChatId: '42', plan: 'free' });
  await dispatchAlert('a1');
  expect(sendMessage).not.toHaveBeenCalled();
  expect(guardian).not.toHaveBeenCalled();
});
