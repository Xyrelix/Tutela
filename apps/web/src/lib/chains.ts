interface ChainMeta {
  label: string;
  color: string;
  mark: string;
  explorer: string;
  // For switching the wallet before a revoke; `add` is offered to wallets that
  // don't know the chain yet (every wallet already knows Ethereum and Sepolia).
  network?: {
    chainId: number;
    add?: {
      chainName: string;
      nativeCurrency: { name: string; symbol: string; decimals: number };
      rpcUrls: string[];
      blockExplorerUrls: string[];
    };
  };
}

export const CHAIN_META: Record<string, ChainMeta> = {
  ethereum: {
    label: 'Ethereum',
    color: '#8b9eff',
    mark: 'Ξ',
    explorer: 'https://etherscan.io',
    network: { chainId: 1 },
  },
  base: {
    label: 'Base',
    color: '#4f7dff',
    mark: 'B',
    explorer: 'https://basescan.org',
    network: {
      chainId: 8453,
      add: {
        chainName: 'Base',
        nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
        rpcUrls: ['https://mainnet.base.org'],
        blockExplorerUrls: ['https://basescan.org'],
      },
    },
  },
  sepolia: {
    label: 'Sepolia',
    color: '#8b9eff',
    mark: 'Ξ',
    explorer: 'https://sepolia.etherscan.io',
    // Phone wallets often hide testnets, so give them what they need to add Sepolia.
    network: {
      chainId: 11155111,
      add: {
        chainName: 'Sepolia',
        nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
        rpcUrls: ['https://ethereum-sepolia-rpc.publicnode.com'],
        blockExplorerUrls: ['https://sepolia.etherscan.io'],
      },
    },
  },
  'base-sepolia': {
    label: 'Base Sepolia',
    color: '#6dce9a',
    mark: 'B',
    explorer: 'https://sepolia.basescan.org',
    network: {
      chainId: 84532,
      add: {
        chainName: 'Base Sepolia',
        nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
        rpcUrls: ['https://sepolia.base.org'],
        blockExplorerUrls: ['https://sepolia.basescan.org'],
      },
    },
  },
  'robinhood-testnet': {
    label: 'Robinhood Testnet',
    color: '#ffb15c',
    mark: 'R',
    explorer: 'https://explorer.testnet.chain.robinhood.com',
  },
  'arc-testnet': {
    label: 'Arc Testnet',
    color: '#7fd8e8',
    mark: 'A',
    explorer: 'https://explorer.testnet.arc.io',
    network: {
      chainId: 5042002,
      add: {
        chainName: 'Arc Testnet',
        // Arc's native gas token is USDC, with 18 decimals at the native level.
        nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
        rpcUrls: ['https://rpc.testnet.arc.io'],
        blockExplorerUrls: ['https://explorer.testnet.arc.io'],
      },
    },
  },
  'arc-mainnet': {
    label: 'Arc',
    color: '#3ec5e0',
    mark: 'A',
    explorer: 'https://explorer.arc.io',
    network: {
      chainId: 5042,
      add: {
        chainName: 'Arc',
        nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
        rpcUrls: ['https://rpc.mainnet.arc.io'],
        blockExplorerUrls: ['https://explorer.arc.io'],
      },
    },
  },
};

const DEFAULT_EXPLORER = CHAIN_META.sepolia.explorer;

export function explorerAddressUrl(chain: string, address: string): string {
  return `${CHAIN_META[chain]?.explorer ?? DEFAULT_EXPLORER}/address/${address}`;
}

export function explorerTxUrl(chain: string, txHash: string): string {
  return `${CHAIN_META[chain]?.explorer ?? DEFAULT_EXPLORER}/tx/${txHash}`;
}

// Moves the browser wallet onto the wallet record's chain, adding it first if the
// wallet doesn't know it (EIP-3085 error 4902). Chains without `network` are left as-is.
export async function switchWalletToChain(chain: string): Promise<void> {
  const network = CHAIN_META[chain]?.network;
  if (!network || !window.ethereum) return;
  const chainId = `0x${network.chainId.toString(16)}`;
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  } catch (err) {
    // Mobile wallets don't all answer an unknown chain with 4902 (some send -32603 or wrap it),
    // so try adding it on anything except the user saying no.
    if ((err as { code?: number }).code === 4001 || !network.add) throw err;
    await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId, ...network.add }] });
  }
}
