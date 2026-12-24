// Guardian mode on Terminal 3 (T3N). A user's Telegram chat id is sealed in the
// `guardian` enclave contract, and alerts are sent from inside it, so Tutela's
// database never links a wallet to a person. See apps/t3/guardian for the contract.
import type { T3nClient, GuestToHostHandlers } from '@terminal3/t3n-sdk';

type Sdk = typeof import('@terminal3/t3n-sdk');

const TELEGRAM_HOST = 'api.telegram.org';
// What a user must hold to enroll. Creating the grant needs 10,000 credits *held* (not
// spent); enrollment itself spends ~280 (measured on testnet, Dec 2026).
// ponytail: funded credits can't be taken back, so each user ties up ~10k; ~95 users per 1M.
const USER_CREDIT_TARGET = Number(process.env.T3_USER_CREDITS ?? 10_500);
// Each alert is an outbound HTTPS call from the enclave: ~70 credits.
const AGENT_TOPUP_CREDITS = 500;

function config() {
  const env = {
    apiKey: process.env.T3N_API_KEY?.trim(),
    orgDid: process.env.T3_ORG_DID?.trim(),
    agentDid: process.env.T3_AGENT_DID?.trim(),
    agentApiKey: process.env.T3_AGENT_API_KEY?.trim(),
    contract: process.env.T3_GUARDIAN_CONTRACT?.trim(),
  };
  for (const [name, value] of Object.entries(env)) {
    if (!value) throw new Error(`Guardian mode is not configured: missing ${name}`);
  }
  return env as Record<keyof typeof env, string>;
}

export function isGuardianConfigured(): boolean {
  try {
    config();
    return true;
  } catch {
    return false;
  }
}

// The SDK ships ESM only and this API compiles to CommonJS, where tsc would turn
// import() into require(). Function() keeps a real dynamic import.
// ponytail: drop this once the API moves to ESM or the SDK ships a CJS build.
const importEsm = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<Sdk>;

let loaded: ReturnType<typeof load> | null = null;
async function load() {
  const t3 = await importEsm('@terminal3/t3n-sdk');
  t3.setEnvironment('testnet');
  const [wasmComponent, trustAnchor] = await Promise.all([t3.loadWasmComponent(), t3.resolveTrustAnchor('testnet')]);
  return { t3, wasmComponent, trustAnchor };
}
function sdk() {
  loaded ??= load().catch((err) => {
    loaded = null;
    throw err;
  });
  return loaded;
}

export function isStaleTrustError(message: string): boolean {
  return /attestation verification failed|not in allowlist/i.test(message);
}

async function newClient(handlers: GuestToHostHandlers, retried = false): Promise<T3nClient> {
  const { t3, wasmComponent, trustAnchor } = await sdk();
  const client = new t3.T3nClient({ wasmComponent, trustAnchor, handlers });
  try {
    await client.handshake();
  } catch (err) {
    // T3 rolled its nodes and signed a new trust manifest, but ours was loaded at startup
    // (Dec 24: every sign-up failed until a restart). Reload it once and try again.
    if (retried || !isStaleTrustError((err as Error).message)) throw err;
    console.warn('[guardian] trust manifest is stale; reloading it');
    loaded = null;
    return newClient(handlers, true);
  }
  return client;
}

async function contractVersion(contract: string) {
  const { t3 } = await sdk();
  return t3.getContractVersion(t3.getNodeUrl(), contract);
}

// The developer (tenant) session administers the Tutela org. Sessions expire, so
// a failed call drops the cached one and the next call signs in again.
let tenantSession: Promise<T3nClient> | null = null;
async function withTenant<T>(fn: (t3n: T3nClient) => Promise<T>): Promise<T> {
  tenantSession ??= (async () => {
    const { t3 } = await sdk();
    const { apiKey } = config();
    const address = t3.eth_get_address(apiKey);
    const client = await newClient({ EthSign: t3.metamask_sign(address, undefined, apiKey) });
    await client.authenticate(t3.createEthAuthInput(address));
    return client;
  })();
  try {
    return await fn(await tenantSession);
  } catch (err) {
    tenantSession = null;
    if (isStaleTrustError((err as Error).message)) loaded = null; // next call reloads the manifest
    throw err;
  }
}

/**
 * Email-code login for a user: T3 emails a code, `getOtpCode` must return it
 * (codes expire after ~60s). Gives the user their own DID without a wallet.
 */
export async function signInWithEmail(
  email: string,
  getOtpCode: () => Promise<string>,
  retried = false
): Promise<{ client: T3nClient; did: string }> {
  const { t3 } = await sdk();
  const client = await newClient({});
  try {
    const did = (await client.authenticate(t3.createEmailOtpAuthInput({ email, getOtpCode }))).value;
    return { client, did };
  } catch (err) {
    // The attestation check runs before any code is emailed, so a retry doesn't double-send.
    if (retried || !isStaleTrustError((err as Error).message)) throw err;
    console.warn('[guardian] trust manifest is stale; reloading it');
    loaded = null;
    return signInWithEmail(email, getOtpCode, true);
  }
}

/** Prefix a failure with the step it happened in, so logs say which T3 call broke. */
async function step<T>(name: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Error) err.message = `${name}: ${err.message}`;
    throw err;
  }
}

/**
 * Enroll a signed-in user: register them under the Tutela org, make sure they can
 * pay for their own calls, seal their chat id, and let Tutela's agent send alerts.
 */
export async function enrollGuardian(user: { client: T3nClient; did: string }, chatId: string, firstName: string) {
  const { t3 } = await sdk();
  const { orgDid, agentDid, contract } = config();

  await step('register', () =>
    user.client.submitUserInput({
      profile: { first_name: firstName.slice(0, 64) || 'Tutela', last_name: 'User' },
      organisationDid: orgDid.replace(/^did:t3n:/, ''), // the contract wants bare 40-hex
    })
  );

  // Membership lets the user be funded and call Tutela's contract. Ensure it on every
  // enrollment: it used to happen only when credits were short, and users who already
  // had enough reached `seal` as non-members (Dec 24).
  const addMember = (strict: boolean) =>
    withTenant((t3n) =>
      t3n.addOrganisationMember(orgDid, user.did).catch((err) => {
        if (strict) throw err;
        console.warn('[guardian] addOrganisationMember failed (may already be a member)', (err as Error).message);
      })
    );
  await step('member', () => addMember(false));

  // Top up to the target, so repeat enrollments only cover what was spent.
  const balance = (await step('balance', () => user.client.getBalance())).available;
  const shortfall = Math.ceil(t3.toBaseUnits(USER_CREDIT_TARGET) - balance);
  if (shortfall > 0) {
    await step('fund', () => withTenant((t3n) => t3n.fundAgent(user.did, shortfall, { note: 'guardian enrollment' })));
  }

  const seal = async () =>
    user.client.executeAndDecode({
      contract_id: contract,
      contract_version: await contractVersion(contract),
      function_name: 'enroll',
      input: { chat_id: chatId },
    });
  await step('seal', async () => {
    try {
      return await seal();
    } catch (err) {
      if (!/not a member/i.test((err as Error).message)) throw err;
      // Membership may not have landed yet, or the first add failed quietly: add it, loudly this time, and retry once.
      await addMember(true);
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return seal();
    }
  });

  await step('grant', () =>
    user.client.updateMemberDelegation(
      t3.fanOutGrant({ grantee: agentDid, contract_id: contract, scopes: [], allowed_hosts: [TELEGRAM_HOST] }, ['alert'])
    )
  );
}

/** Delete the user's sealed chat id. Only the user can do this, from their own session. */
export async function forgetGuardian(user: { client: T3nClient }) {
  const { contract } = config();
  await user.client.executeAndDecode({
    contract_id: contract,
    contract_version: await contractVersion(contract),
    function_name: 'forget',
    input: {},
  });
}

async function invokeAlert(userDid: string, text: string) {
  const { t3 } = await sdk();
  const { agentApiKey, contract } = config();
  return (await t3.invoke({
    baseUrl: t3.getNodeUrl(),
    apiKey: agentApiKey,
    request: {
      contract_id: contract,
      contract_version: await contractVersion(contract),
      function_name: 'alert',
      pii_did: userDid,
      input: { text },
    },
  })) as { sent?: boolean; status?: number };
}

/**
 * Ask the enclave to send `text` to the user's sealed Telegram chat. The agent pays;
 * when it runs dry it is topped up from the tenant balance and the alert is retried once.
 */
export async function sendGuardianAlert(userDid: string, text: string): Promise<boolean> {
  try {
    return Boolean((await invokeAlert(userDid, text)).sent);
  } catch (err) {
    if ((err as { reason?: string }).reason !== 'insufficient_credit') throw err;
    const { t3 } = await sdk();
    const { agentDid } = config();
    await withTenant((t3n) => t3n.fundAgent(agentDid, t3.toBaseUnits(AGENT_TOPUP_CREDITS), { note: 'guardian alerts top-up' }));
    console.log(`[guardian] topped up agent with ${AGENT_TOPUP_CREDITS} credits`);
    return Boolean((await invokeAlert(userDid, text)).sent);
  }
}
