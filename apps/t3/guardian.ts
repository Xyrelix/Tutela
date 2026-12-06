// Guardian contract on T3N testnet: register it, seal a chat id, and have the
// Tutela agent send a Telegram alert from inside the enclave.
//
//   npx tsx --env-file=.env guardian.ts --register      (TELEGRAM_BOT_TOKEN in .env)
//   npx tsx --env-file=.env guardian.ts --seed-token    (re-seal the token only)
//   CHAT_ID=<telegram chat id> npx tsx --env-file=.env guardian.ts --enroll
//   npx tsx --env-file=.env guardian.ts --alert
//
// For this test the tenant plays the user; real users enroll from the bot.
import { readFile } from "fs/promises";
import {
  T3nClient,
  TenantClient,
  setEnvironment,
  getNodeUrl,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  getContractVersion,
  fanOutGrant,
  invoke,
  toBaseUnits,
  formatTokens,
  type BoundGrant,
} from "@terminal3/t3n-sdk";

setEnvironment("testnet");

const T3N_API_KEY = process.env.T3N_API_KEY!;
const address = eth_get_address(T3N_API_KEY);
const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor("testnet"),
  wasmComponent: await loadWasmComponent(),
  handlers: { EthSign: metamask_sign(address, undefined, T3N_API_KEY) },
});
await t3n.handshake();
const tenantDid = (await t3n.authenticate(createEthAuthInput(address))).value;
const tenant = new TenantClient({ t3n, baseUrl: getNodeUrl(), tenantDid });
console.log("Connected as:", tenantDid);

const WASM_PATH = "guardian/target/wasm32-wasip2/release/tutela_guardian.wasm";
const TAIL = "guardian";
const VERSION = "0.1.0";
const contractName = `z:${tenantDid.slice("did:t3n:".length)}:${TAIL}`;
const agentDid = process.env.AGENT_DID!;
const flag = (f: string) => process.argv.includes(f);

if (flag("--register")) {
  const { contract_id } = await tenant.contracts.register({ tail: TAIL, version: VERSION, wasm: await readFile(WASM_PATH) });
  console.log(`registered ${contractName} ${VERSION} as contract id ${contract_id} — save it`);
  const acl = { writers: { only: [contract_id] }, readers: { only: [contract_id] } };
  for (const tail of ["guardian", "secrets"]) {
    try {
      await tenant.maps.create({ tail, visibility: "private", ...acl });
      console.log(`created map ${tail}`);
    } catch (err) {
      if (!/already.?exists/i.test(String((err as Error).message))) throw err;
      await tenant.maps.update(tail, acl);
      console.log(`map ${tail} existed — now granted to contract id ${contract_id}`);
    }
  }
}

if (flag("--register") || flag("--seed-token")) {
  if (!process.env.TELEGRAM_BOT_TOKEN?.trim()) throw new Error("TELEGRAM_BOT_TOKEN is empty; add it to .env");
  // Control-plane write: lands in the private map; only the contract can read it back.
  await tenant.executeControl("map-entry-set", {
    map_name: tenant.canonicalName("secrets"),
    key: "telegram_bot_token",
    value: process.env.TELEGRAM_BOT_TOKEN!,
  });
  console.log("bot token sealed in secrets");
}

const version = () => getContractVersion(getNodeUrl(), contractName);

if (flag("--enroll")) {
  const res = await t3n.executeAndDecode({
    contract_id: contractName,
    contract_version: await version(),
    function_name: "enroll",
    input: { chat_id: process.env.CHAT_ID! },
  });
  console.log("enroll:", res);
  await t3n.updateMemberDelegation(
    fanOutGrant<BoundGrant>(
      { grantee: agentDid, contract_id: contractName, scopes: [], allowed_hosts: ["api.telegram.org"] },
      ["alert"],
    ),
  );
  console.log(`granted ${agentDid} → ${contractName}:alert (egress api.telegram.org)`);
}

// Agents pay for their own calls and start at zero; top up from my balance.
if (flag("--fund-agent")) {
  const credits = Number(process.env.CREDITS ?? 50);
  await t3n.fundAgent(agentDid, toBaseUnits(credits), { note: "guardian alerts" });
  console.log(`funded ${agentDid} with ${credits} credits; my balance: ${formatTokens((await t3n.getBalance()).available)}`);
}

if (flag("--alert")) {
  const res = await invoke({
    baseUrl: getNodeUrl(),
    apiKey: process.env.AGENT_API_KEY!,
    request: {
      contract_id: contractName,
      contract_version: await version(),
      function_name: "alert",
      pii_did: tenantDid,
      input: { text: "Tutela guardian test: this alert was sent from inside a Terminal 3 enclave. Tutela never saw your chat id." },
    },
  });
  console.log("alert:", JSON.stringify(res));
}

// Self-call alert as the tenant, then show what the recent calls cost me.
if (flag("--cost")) {
  // Direct calls need their own egress grant: grantee is me.
  await t3n.updateMemberDelegation(
    fanOutGrant<BoundGrant>({ grantee: tenantDid, contract_id: contractName, scopes: [], allowed_hosts: ["api.telegram.org"] }, ["alert"]),
  );
  const before = (await t3n.getBalance()).available;
  const res = await t3n.executeAndDecode({
    contract_id: contractName,
    contract_version: await version(),
    function_name: "alert",
    input: { text: "Tutela guardian test: sent from inside a Terminal 3 enclave. Tutela never saw your chat id." },
  });
  console.log("self alert:", JSON.stringify(res), "| cost:", formatTokens(before - (await t3n.getBalance()).available));
  const usage = await t3n.getUsage({ limit: 12 });
  for (const e of usage.entries) {
    const r = e.reason as Record<string, unknown> | null | undefined;
    console.log(" ", new Date(e.timestamp_ms).toISOString().slice(11, 19), e.kind, e.direction, formatTokens(e.amount),
      r ? JSON.stringify({ ...r, script_name: undefined }) : "", e.note ?? "");
  }
}

if (flag("--usage")) {
  const usage = await t3n.getUsage();
  console.log("entries:", usage.entries.length, "balance:", formatTokens(usage.balance.available));
  for (const e of usage.entries.slice(0, 15)) {
    const r = e.reason as Record<string, unknown> | null | undefined;
    console.log(" ", new Date(e.timestamp_ms).toISOString().slice(5, 19), e.kind, e.direction, formatTokens(e.amount), r ? JSON.stringify({ ...r, script_name: undefined }) : "");
  }
}
