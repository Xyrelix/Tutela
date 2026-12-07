import { chatKey, isRetryableOtpError, parseWatch } from './guardianBot';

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
