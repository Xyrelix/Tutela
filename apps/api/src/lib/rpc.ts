// Official public RPCs, used where Tutela doesn't reach a chain through Alchemy or where
// Etherscan's free tier lacks the proxy module (Base mainnet).
// ponytail: shared public endpoints; move to Alchemy (arc-testnet/arc-mainnet.g.alchemy.com)
// once those networks are enabled on the Alchemy app, if rate limits bite.
export const PUBLIC_RPC_BY_CHAIN: Record<string, string> = {
  'arc-testnet': 'https://rpc.testnet.arc.io',
  'arc-mainnet': 'https://rpc.mainnet.arc.io',
  base: 'https://mainnet.base.org',
};

const ALCHEMY_HOST_BY_CHAIN: Record<string, string> = {
  ethereum: 'eth-mainnet.g.alchemy.com',
  base: 'base-mainnet.g.alchemy.com',
  sepolia: 'eth-sepolia.g.alchemy.com',
  'base-sepolia': 'base-sepolia.g.alchemy.com',
  'robinhood-testnet': 'robinhood-testnet.g.alchemy.com',
};

// Alchemy where the app has the network, otherwise the chain's public RPC.
export function rpcUrlFor(chain: string): string | undefined {
  const host = ALCHEMY_HOST_BY_CHAIN[chain];
  return host ? `https://${host}/v2/${process.env.ALCHEMY_API_KEY}` : PUBLIC_RPC_BY_CHAIN[chain];
}
