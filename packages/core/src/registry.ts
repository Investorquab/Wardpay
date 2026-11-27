import { type Address, getAddress, type PublicClient } from 'viem';
import { PAYEE_REGISTRY_ABI } from './registry-artifact.js';
import type { Route, VendorRecord } from './types.js';

export { PAYEE_REGISTRY_ABI, PAYEE_REGISTRY_BYTECODE } from './registry-artifact.js';

/** Seconds a payout change waits on the deployed registries (72 hours). */
export const REGISTRY_DELAY_SECONDS = 72 * 3600;

type RawRoute = { chainId: bigint; token: Address; payTo: Address };

const toRoute = (r: RawRoute): Route => ({
  chainId: Number(r.chainId),
  token: getAddress(r.token),
  payTo: getAddress(r.payTo),
});

/**
 * Read one vendor from the PayeeRegistry. Returns null when the owner address isn't registered.
 * Always read fresh before paying: a route proposed a minute ago must already show as pending.
 */
export async function readVendor(
  client: PublicClient,
  registry: Address,
  owner: Address,
): Promise<VendorRecord | null> {
  const [vendor, routes, pending, eta] = await client.readContract({
    address: registry,
    abi: PAYEE_REGISTRY_ABI,
    functionName: 'getVendor',
    args: [owner],
  });
  if (vendor.registeredAt === 0n) return null;
  return {
    owner: getAddress(owner),
    name: vendor.name,
    agent: getAddress(vendor.agent),
    routes: routes.map(toRoute),
    pending: eta === 0n ? null : { routes: pending.map(toRoute), eta: Number(eta) },
    routesChangedAt: Number(vendor.routesChangedAt),
  };
}

/** The on-chain yes/no for one payout, used as a second check right before HSP is asked to pay. */
export async function isPayableOnChain(
  client: PublicClient,
  registry: Address,
  owner: Address,
  route: Route,
): Promise<boolean> {
  return client.readContract({
    address: registry,
    abi: PAYEE_REGISTRY_ABI,
    functionName: 'isPayable',
    args: [owner, BigInt(route.chainId), route.token, route.payTo],
  });
}
