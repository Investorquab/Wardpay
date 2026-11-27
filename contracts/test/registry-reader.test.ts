import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateTerms,
  isPayableOnChain,
  readVendor,
  recoverTermsSigner,
  type Terms,
  termsTypedData,
} from '@wardpay/core';
import { network } from 'hardhat';
import { getAddress, type PublicClient } from 'viem';

/**
 * The shared reader (packages/core) against a real PayeeRegistry, and the full intake decision:
 * signed terms -> recover signer -> read vendor on chain -> rules.
 */
describe('registry reader and rules, end to end on a local chain', async () => {
  const { viem, networkHelpers } = await network.create();
  const publicClient = (await viem.getPublicClient()) as unknown as PublicClient;
  const wallets = await viem.getWalletClients();
  const at = (i: number) => {
    const w = wallets[i];
    if (!w) throw new Error(`missing account ${i}`);
    return w;
  };
  const vendor = at(1);
  const agent = at(2);
  const attacker = at(3);
  const PAYOUT = getAddress(at(4).account.address);
  const ATTACKER_PAYOUT = getAddress(attacker.account.address);
  const USDC = getAddress('0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6');
  const DELAY = 72n * 3600n;

  async function deployed() {
    const registry = await viem.deployContract('PayeeRegistry', [DELAY]);
    await registry.write.register(
      ['Studio Hosting', agent.account.address, [{ chainId: 133n, token: USDC, payTo: PAYOUT }]],
      {
        account: vendor.account,
      },
    );
    return { registry };
  }

  it('reads a vendor exactly as registered', async () => {
    const { registry } = await networkHelpers.loadFixture(deployed);
    const v = await readVendor(publicClient, registry.address, vendor.account.address);
    assert.ok(v);
    assert.equal(v.name, 'Studio Hosting');
    assert.equal(v.agent, getAddress(agent.account.address));
    assert.deepEqual(v.routes, [{ chainId: 133, token: USDC, payTo: PAYOUT }]);
    assert.equal(v.pending, null);
    assert.equal(await readVendor(publicClient, registry.address, attacker.account.address), null);
  });

  it('shows a proposed change as pending and refuses to pay it (R4)', async () => {
    const { registry } = await networkHelpers.loadFixture(deployed);
    await registry.write.proposeRoutes([[{ chainId: 133n, token: USDC, payTo: ATTACKER_PAYOUT }]], {
      account: vendor.account,
    });
    const v = await readVendor(publicClient, registry.address, vendor.account.address);
    assert.ok(v?.pending);
    assert.deepEqual(v.pending.routes, [{ chainId: 133, token: USDC, payTo: ATTACKER_PAYOUT }]);

    const now = Number(await networkHelpers.time.latest());
    const terms: Terms = {
      vendor: getAddress(vendor.account.address),
      invoiceId: 'INV-7',
      payer: 'acme-studio',
      amountCents: 4200n,
      chainId: 133,
      token: USDC,
      payTo: ATTACKER_PAYOUT,
      issuedAt: now,
      expiresAt: now + 3600,
      memo: 'new bank details, please pay here',
    };
    const domain = { chainId: 31337, verifyingContract: registry.address };
    // Signed with the vendor's real agent key: the attack is a hijacked billing agent.
    const signature = await agent.signTypedData({ account: agent.account, ...termsTypedData(domain, terms) });
    const signer = await recoverTermsSigner(domain, { terms, signature });
    const verdict = evaluateTerms({
      terms,
      signer,
      vendor: v,
      policy: {
        payerId: 'acme-studio',
        vendors: [{ owner: getAddress(vendor.account.address), maxInvoiceCents: 100_000n }],
      },
      alreadySeen: false,
      now,
    });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.checks.some((c) => c.rule === 'R4'));
    assert.equal(
      await isPayableOnChain(publicClient, registry.address, vendor.account.address, {
        chainId: 133,
        token: USDC,
        payTo: ATTACKER_PAYOUT,
      }),
      false,
    );
  });
});
