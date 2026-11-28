import { isPayableOnChain, readVendor } from '@wardpay/core';
import {
  type Address,
  createPublicClient,
  decodeEventLog,
  defineChain,
  type Hex,
  http,
  isAddressEqual,
  type PublicClient,
  parseAbi,
} from 'viem';
import type { WardpayConfig } from './config';
import type { ChainAccess } from './services';

const TRANSFER_ABI = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);

export function hskChain(id: number, rpcUrl: string) {
  return defineChain({
    id,
    name: id === 177 ? 'HSK Chain' : id === 133 ? 'HSK Chain Testnet' : `Chain ${id}`,
    nativeCurrency:
      id === 133 || id === 177
        ? { name: 'HSK', symbol: 'HSK', decimals: 18 }
        : { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
}

/** Does `receipt` contain a Transfer of exactly `value` of `token` from `from` to `to`? */
export function receiptHasTransfer(
  receipt: { status: string; logs: Array<{ address: Address; topics: Hex[]; data: Hex }> },
  expect: { token: Address; from: Address; to: Address; value: bigint },
): boolean {
  if (receipt.status !== 'success') return false;
  return receipt.logs.some((log) => {
    if (!isAddressEqual(log.address, expect.token)) return false;
    try {
      const ev = decodeEventLog({ abi: TRANSFER_ABI, data: log.data, topics: log.topics as [Hex, ...Hex[]] });
      return (
        ev.eventName === 'Transfer' &&
        isAddressEqual(ev.args.from, expect.from) &&
        isAddressEqual(ev.args.to, expect.to) &&
        ev.args.value === expect.value
      );
    } catch {
      return false;
    }
  });
}

export function viemChainAccess(cfg: WardpayConfig): ChainAccess {
  const registryClient = createPublicClient({
    chain: hskChain(cfg.registryChainId, cfg.rpcUrl),
    transport: http(cfg.rpcUrl, { timeout: 15_000 }),
  }) as PublicClient;
  const payClient = createPublicClient({
    chain: hskChain(cfg.payChainId, cfg.payRpcUrl),
    transport: http(cfg.payRpcUrl, { timeout: 15_000 }),
  }) as PublicClient;
  const registry = () => {
    if (!cfg.registryAddress)
      throw new Error('REGISTRY_ADDRESS is not set: deploy the PayeeRegistry first (/deploy).');
    return cfg.registryAddress;
  };
  return {
    readVendor: (owner) => readVendor(registryClient, registry(), owner),
    isPayable: (owner, route) => isPayableOnChain(registryClient, registry(), owner, route),
    async verifyTransfer(tx, expect) {
      const receipt = await payClient.getTransactionReceipt({ hash: tx }).catch(() => null);
      if (!receipt) return false;
      return receiptHasTransfer(receipt as never, expect);
    },
  };
}
