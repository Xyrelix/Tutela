import { isStaleTrustError } from './guardian';

describe('isStaleTrustError', () => {
  it('matches the error T3 gives after it rolls its nodes (Dec 24 log)', () => {
    expect(
      isStaleTrustError(
        'DKG attestation verification failed for https://cn-api.sg.testnet.t3n.terminal3.io: 0/3 quotes valid ' +
          '(peer QmPk4: RTMR1 not in allowlist, RTMR1 DS9xM9q0xMCX…). Refusing to encapsulate to an unverified ML-KEM key'
      )
    ).toBe(true);
  });

  it('ignores ordinary failures', () => {
    expect(isStaleTrustError('RPC Error: Internal error [cb81b9fd]')).toBe(false);
    expect(isStaleTrustError('otp_timeout')).toBe(false);
  });
});
