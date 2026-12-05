import { ownerTopic, syncWatchedOwners } from './watchedOwners';
import { prisma } from '../db/client';

jest.mock('../db/client', () => ({ prisma: { wallet: { findMany: jest.fn() } } }));

const KEEP = '0x1111111111111111111111111111111111111111';
const ADD = '0x2222222222222222222222222222222222222222';
const STALE = '0x3333333333333333333333333333333333333333';

describe('syncWatchedOwners', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    process.env.ALCHEMY_AUTH_TOKEN = 'test-token';
    process.env.NODE_ENV = 'production';
  });
  afterAll(() => {
    delete process.env.ALCHEMY_AUTH_TOKEN;
    process.env.NODE_ENV = 'test';
  });

  it('pads an address into a topic', () => {
    expect(ownerTopic('0xAbC0000000000000000000000000000000000001')).toBe(
      '0x000000000000000000000000abc0000000000000000000000000000000000001'
    );
  });

  it('adds missing wallets and deletes ones no longer monitored', async () => {
    (prisma.wallet.findMany as jest.Mock).mockResolvedValue([{ address: KEEP }, { address: ADD }]);
    const ok = (body: unknown) => ({ ok: true, json: async () => body });
    fetchMock
      .mockResolvedValueOnce(ok({ data: [ownerTopic(KEEP), ownerTopic(STALE)], pagination: { cursors: {} } }))
      .mockResolvedValue(ok({}));

    await syncWatchedOwners();

    const calls = fetchMock.mock.calls.map(([, init]) => [init.method, init.body && JSON.parse(init.body)]);
    expect(calls).toEqual([
      ['GET', undefined],
      ['POST', { items: [ownerTopic(ADD)] }],
      ['PATCH', { delete: [ownerTopic(STALE)] }],
    ]);
  });

  it('does nothing without an auth token, or outside production', async () => {
    delete process.env.ALCHEMY_AUTH_TOKEN;
    await syncWatchedOwners();
    process.env.ALCHEMY_AUTH_TOKEN = 'test-token';
    process.env.NODE_ENV = 'development';
    await syncWatchedOwners();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
