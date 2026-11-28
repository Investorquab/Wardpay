import { encodeAbiParameters, getAddress, keccak256, pad, toHex } from 'viem';
import { describe, expect, it } from 'vitest';
import { receiptHasTransfer } from '../src/server/chain';

const TOKEN = getAddress('0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238');
const OTHER_TOKEN = getAddress('0x00000000000000000000000000000000000000cc');
const PAYER = getAddress('0xe14F826cD763CB2E2836613883Bc142F28188Ede');
const PAYOUT = getAddress('0xb14595ebdd3f0067c52714a00974868B78F13359');
const ATTACKER = getAddress('0x000000000000000000000000000000000000dEaD');
const TRANSFER = keccak256(toHex('Transfer(address,address,uint256)'));

const log = (token: string, from: string, to: string, value: bigint) => ({
  address: token as `0x${string}`,
  topics: [TRANSFER, pad(from as `0x${string}`), pad(to as `0x${string}`)] as `0x${string}`[],
  data: encodeAbiParameters([{ type: 'uint256' }], [value]),
});
const expectPaid = { token: TOKEN, from: PAYER, to: PAYOUT, value: 100_021n };

describe('on-chain confirmation of a payment', () => {
  it('accepts the exact transfer from the payer to the registered address', () => {
    expect(
      receiptHasTransfer({ status: 'success', logs: [log(TOKEN, PAYER, PAYOUT, 100_021n)] }, expectPaid),
    ).toBe(true);
  });

  it.each([
    ['a failed transaction', { status: 'reverted', logs: [log(TOKEN, PAYER, PAYOUT, 100_021n)] }],
    ['another token contract', { status: 'success', logs: [log(OTHER_TOKEN, PAYER, PAYOUT, 100_021n)] }],
    ['money to another address', { status: 'success', logs: [log(TOKEN, PAYER, ATTACKER, 100_021n)] }],
    ['money from someone else', { status: 'success', logs: [log(TOKEN, ATTACKER, PAYOUT, 100_021n)] }],
    ['less than the total', { status: 'success', logs: [log(TOKEN, PAYER, PAYOUT, 100_020n)] }],
    ['more than the total', { status: 'success', logs: [log(TOKEN, PAYER, PAYOUT, 100_022n)] }],
    ['no logs at all', { status: 'success', logs: [] }],
    [
      'a log that only looks like a transfer',
      {
        status: 'success',
        logs: [
          {
            ...log(TOKEN, PAYER, PAYOUT, 100_021n),
            topics: [
              keccak256(toHex('Approval(address,address,uint256)')),
              pad(PAYER),
              pad(PAYOUT),
            ] as `0x${string}`[],
          },
        ],
      },
    ],
  ])('refuses %s', (_name, receipt) => {
    expect(receiptHasTransfer(receipt as never, expectPaid)).toBe(false);
  });
});
