import { formatUnits } from 'viem';

export function shortAddress(address: string): string {
  if (address.includes('...')) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

// Approval amounts are raw base-unit integers. With the token's decimals they read as
// token units ("1.5"); without them (lookup failed) a 20+ digit string is truncated so
// it never breaks the layout.
export function formatAmount(amount: string, decimals?: number): string {
  if (decimals !== undefined && /^\d+$/.test(amount)) {
    const [whole, fraction = ''] = formatUnits(BigInt(amount), decimals).split('.');
    const shown = fraction.slice(0, 4).replace(/0+$/, '');
    const units = shown ? `${whole}.${shown}` : whole === '0' && fraction ? '<0.0001' : whole;
    if (units.length <= 16) return units;
  }
  if (amount.length <= 12) return amount;
  return `${amount.slice(0, 6)}…${amount.slice(-4)}`;
}
