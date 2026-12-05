import { prisma } from '../db/client';

// The Alchemy webhooks only deliver Approval logs whose owner (topics[1]) is in this
// Custom Webhook variable, instead of every approval on the chain. Alchemy bills by bytes
// delivered, and the unfiltered firehose used up the free tier.
export const OWNERS_VARIABLE = 'tutela_owners';
const API = `https://dashboard.alchemy.com/api/graphql/variables/${OWNERS_VARIABLE}`;

export function ownerTopic(address: string): string {
  return `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`;
}

async function alchemy(method: string, body?: unknown, query = ''): Promise<unknown> {
  const res = await fetch(`${API}${query}`, {
    method,
    headers: {
      'X-Alchemy-Token': process.env.ALCHEMY_AUTH_TOKEN as string,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Alchemy ${method} ${OWNERS_VARIABLE}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function readVariable(): Promise<Set<string>> {
  const items = new Set<string>();
  let after = '';
  do {
    const page = (await alchemy('GET', undefined, `?limit=50000${after ? `&after=${after}` : ''}`)) as {
      data: string[];
      pagination?: { cursors?: { after?: string } };
    };
    page.data.forEach((item) => items.add(item.toLowerCase()));
    after = page.pagination?.cursors?.after ?? '';
  } while (after);
  return items;
}

// Make the variable match every monitored wallet. Covers backfill and any missed update,
// so callers can fire and forget. ponytail: full diff on each call; fine for thousands of
// wallets, switch to incremental add/delete if it gets slow.
export async function syncWatchedOwners(): Promise<void> {
  // Production only: the variable is shared, so a local API must not overwrite it with
  // local wallets.
  if (!process.env.ALCHEMY_AUTH_TOKEN || process.env.NODE_ENV !== 'production') return;
  const wallets = await prisma.wallet.findMany({ select: { address: true } });
  const wanted = new Set(wallets.map((wallet) => ownerTopic(wallet.address)));
  const current = await readVariable();

  const toAdd = [...wanted].filter((topic) => !current.has(topic));
  const toDelete = [...current].filter((topic) => !wanted.has(topic));
  for (let i = 0; i < toAdd.length; i += 10_000) {
    await alchemy('POST', { items: toAdd.slice(i, i + 10_000) });
  }
  for (let i = 0; i < toDelete.length; i += 10_000) {
    await alchemy('PATCH', { delete: toDelete.slice(i, i + 10_000) });
  }
  if (toAdd.length || toDelete.length) {
    console.log(`[watchedOwners] synced: +${toAdd.length} -${toDelete.length}, ${wanted.size} watched`);
  }
}

export function syncWatchedOwnersInBackground(): void {
  syncWatchedOwners().catch((err) => console.error('[watchedOwners] sync failed', err));
}
