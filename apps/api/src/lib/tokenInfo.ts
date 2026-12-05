import { Contract, JsonRpcProvider } from 'ethers';
import { rpcUrlFor } from './rpc';

export interface TokenInfo {
  symbol: string;
  decimals: number;
}

const ERC20_ABI = ['function symbol() view returns (string)', 'function decimals() view returns (uint8)'];

// Token metadata never changes, so it is cached for the life of the process, misses
// included (a token that fails once is shown by address rather than retried each load).
// ponytail: unbounded in-memory map; bounded by the tokens users actually approve.
const cache = new Map<string, Promise<TokenInfo | null>>();

async function fetchTokenInfo(token: string, chain: string): Promise<TokenInfo | null> {
  const url = rpcUrlFor(chain);
  if (!url) return null;
  const provider = new JsonRpcProvider(url, undefined, { staticNetwork: true });
  const contract = new Contract(token, ERC20_ABI, provider);
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), 8_000);
    });
    const [symbol, decimals] = await Promise.race([
      Promise.all([contract.symbol() as Promise<string>, contract.decimals() as Promise<bigint>]),
      timeout,
    ]);
    return { symbol, decimals: Number(decimals) };
  } catch {
    // Not an ERC-20 with string symbol() (e.g. MKR's bytes32), or the RPC failed.
    return null;
  } finally {
    clearTimeout(timer);
    provider.destroy();
  }
}

export function getTokenInfo(token: string, chain: string): Promise<TokenInfo | null> {
  const key = `${chain}:${token.toLowerCase()}`;
  let info = cache.get(key);
  if (!info) {
    info = fetchTokenInfo(token, chain);
    cache.set(key, info);
  }
  return info;
}
