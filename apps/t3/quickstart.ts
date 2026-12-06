import {
  T3nClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
} from "@terminal3/t3n-sdk";

setEnvironment("testnet");

const T3N_API_KEY = process.env.T3N_API_KEY!;
const wasmComponent = await loadWasmComponent();
const address = eth_get_address(T3N_API_KEY);

const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor("testnet"),
  wasmComponent,
  handlers: { EthSign: metamask_sign(address, undefined, T3N_API_KEY) },
});

await t3n.handshake();
const did = await t3n.authenticate(createEthAuthInput(address));
const tenantDid = did.value;
console.log("Connected as:", tenantDid);

import { TenantClient, getNodeUrl } from "@terminal3/t3n-sdk";

const tenant = new TenantClient({ t3n, baseUrl: getNodeUrl(), tenantDid });
await tenant.tenant.me();
console.log("TenantClient ready.");

import { readFile } from "fs/promises";

const WASM_PATH = "../../../agent-vault-starter/target/wasm32-wasip2/release/agent_vault_starter.wasm";
const CONTRACT_TAIL = "vault";
const CONTRACT_VERSION = "0.1.0";

const tenantId = tenantDid.slice("did:t3n:".length);
const contractName = `z:${tenantId}:${CONTRACT_TAIL}`;

if (process.argv.includes("--register")) {
  let contractId: number | undefined;
  try {
    const result = await tenant.contracts.register({
      tail: CONTRACT_TAIL,
      version: CONTRACT_VERSION,
      wasm: await readFile(WASM_PATH),
    });
    contractId = result.contract_id;
    console.log(`registered ${contractName} as contract id ${contractId} — save it: CONTRACT_ID=${contractId}`);
  } catch (err) {
    if (!/not higher than current version/i.test(String((err as Error).message))) throw err;
    console.log(`${contractName} ${CONTRACT_VERSION} is already registered. To register a new build, raise CONTRACT_VERSION.`);
  }

  if (contractId !== undefined) {
    const acl = { writers: { only: [contractId] }, readers: { only: [contractId] } };
    try {
      await tenant.maps.create({ tail: "vault", visibility: "private", ...acl });
      console.log(`created map z:${tenantId}:vault for contract id ${contractId}`);
    } catch (err) {
      if (!/already.?exists/i.test(String((err as Error).message))) throw err;
      await tenant.maps.update("vault", acl);
      console.log(`map z:${tenantId}:vault already existed — now granted to contract id ${contractId}`);
    }
  }
}

import { getContractVersion, fanOutGrant, invoke, type BoundGrant } from "@terminal3/t3n-sdk";

if (process.argv.includes("--store")) {
  const contractVersion = await getContractVersion(getNodeUrl(), contractName);
  const customer = JSON.parse(await readFile("customer.json", "utf8"));
  const stored = await t3n.executeAndDecode({
    contract_id: contractName,
    contract_version: contractVersion,
    function_name: "store",
    input: customer,
  });
  console.log("store:", stored);
}

import { toBaseUnits, formatTokens } from "@terminal3/t3n-sdk";
import { appendFile } from "fs/promises";

let orgDid = process.env.ORG_DID;
let agentDid = process.env.AGENT_DID;

if (process.argv.includes("--setup-org")) {
  // Creating an org is not idempotent: reuse one we already administer.
  if (!orgDid) {
    const existing = (await t3n.myOrgs()).map((d) => d.value);
    orgDid = existing[0] ?? (await t3n.createOrganisation("Tutela")).value;
    await appendFile(".env", `\nORG_DID=${orgDid}\n`);
    console.log(existing[0] ? `Reusing organisation ${orgDid}` : `Created organisation ${orgDid}`);
  }
  if (!agentDid) {
    const agent = await t3n.createAgent(orgDid, "Tutela Guardian");
    agentDid = agent.agentDid.value;
    // The apiKey is shown once: write it straight to .env (gitignored), never print it.
    await appendFile(".env", `AGENT_DID=${agentDid}\nAGENT_API_KEY=${agent.apiKey}\n`);
    console.log(`Created agent ${agentDid} (API key saved to .env)`);
  }
  await t3n.fundAgent(agentDid, toBaseUnits(5), { note: "initial credit" });
  console.log(`Funded ${agentDid} with 5 credits`);
  console.log("My balance:", formatTokens((await t3n.getBalance()).available));
}

if (process.argv.includes("--grant")) {
  await t3n.updateMemberDelegation(
    fanOutGrant<BoundGrant>(
      { grantee: agentDid!, contract_id: contractName, scopes: [], allowed_hosts: [] },
      ["check"], // one function; store and forget stay off-limits
    ),
  );
  console.log(`granted ${agentDid} → ${contractName}:check`);
}

if (process.argv.includes("--check") || process.argv.includes("--try-store")) {
  const contractVersion = await getContractVersion(getNodeUrl(), contractName);
  const call = (function_name: string, input: unknown) =>
    invoke({
      baseUrl: getNodeUrl(),
      apiKey: process.env.AGENT_API_KEY!, // the agent's own key, never T3N_API_KEY
      request: { contract_id: contractName, contract_version: contractVersion, function_name, pii_did: tenantDid, input },
    });
  if (process.argv.includes("--check")) {
    const input = JSON.parse(await readFile("rules.json", "utf8")); // already { rules: {...} }
    console.log("check:", JSON.stringify(await call("check", input)));
  } else {
    try {
      await call("store", {});
      console.log("unexpected: store succeeded");
    } catch (err) {
      console.log("store refused, as expected:", (err as Error).message);
    }
  }
}

if (process.argv.includes("--log")) {
  const page = await t3n.getActivityLog({ limit: 20 });
  for (const e of page.entries) console.log(e.caller_type, e.actor, "for", e.on_behalf_of, e.function, e.outcome);
}

import { randomBytes } from "crypto";
import { createEmailOtpAuthInput } from "@terminal3/t3n-sdk";

if (process.argv.includes("--user-test")) {
  const email = process.env.TEST_EMAIL!;
  const emailLogin = process.argv.includes("--email-login"); // wallet-free path
  // Poll otp.txt for the code the user pastes; T3 codes live ~60s.
  const waitForOtp = async () => {
    const t0 = Date.now();
    console.log("   waiting for the code in otp.txt (expires ~60s)...");
    for (let i = 0; i < 300; i++) {
      const code = (await readFile("otp.txt", "utf8").catch(() => "")).trim();
      if (code) { console.log(`   code arrived after ${Math.round((Date.now() - t0) / 1000)}s`); return code; }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error("no OTP code arrived in otp.txt");
  };

  // A throwaway "Tutela user": in-memory wallet, or email-only login.
  const userKey = "0x" + randomBytes(32).toString("hex");
  const userAddr = eth_get_address(userKey);
  const user = new T3nClient({
    trustAnchor: await resolveTrustAnchor("testnet"),
    wasmComponent,
    handlers: emailLogin ? {} : { EthSign: metamask_sign(userAddr, undefined, userKey) },
  });
  await user.handshake();
  const userDid = (
    await user.authenticate(
      emailLogin ? createEmailOtpAuthInput({ email, getOtpCode: waitForOtp }) : createEthAuthInput(userAddr),
    )
  ).value;
  const bal = async () => formatTokens((await user.getBalance()).available);
  console.log(`1. user signed in (${emailLogin ? "email" : "wallet"}):`, userDid, "balance:", await bal());

  // Only registered users can join an org, and registering needs a verified email.
  // Email login already proved it; a wallet session must prove it with an OTP.
  if (!emailLogin) {
    const request = { emailChannel: { emailAddress: email } };
    await user.otpRequest(request);
    const verified = await user.otpVerify({ otpCode: await waitForOtp(), request });
    console.log("1b. otpVerify:", JSON.stringify({ ...verified, email: verified.email ? "(set)" : undefined }));
    if (verified.status || verified.mergeSuggestion) throw new Error("email not bound to this DID — see otpVerify above");
  }
  const reg = await user.submitUserInput({
    profile: { first_name: "Guardian", last_name: "Test" },
    organisationDid: orgDid!.replace(/^did:t3n:/, ""), // contract wants bare 40-hex
  });
  console.log("1c. registered user:", JSON.stringify(reg));

  await t3n.addOrganisationMember(orgDid!, userDid).catch((e) => console.log("   (add member:", (e as Error).message, ")"));
  console.log("2. added to org", orgDid);

  await t3n.fundAgent(userDid, toBaseUnits(1), { note: "guardian user test" });
  console.log("3. funded 1 credit, user balance:", await bal());

  const contractVersion = await getContractVersion(getNodeUrl(), contractName);
  const customer = JSON.parse(await readFile("customer.json", "utf8"));
  const stored = await user.executeAndDecode({
    contract_id: contractName, contract_version: contractVersion, function_name: "store", input: customer,
  });
  console.log("4. user self-call store:", stored, "user balance now:", await bal());

  const page = await t3n.getActivityLog({ limit: 10, did: userDid });
  for (const e of page.entries) console.log("   log:", e.caller_type, e.actor, e.function, e.outcome);
}
