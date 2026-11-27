import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { network } from 'hardhat';
import { getAddress } from 'viem';

const DELAY = 72n * 3600n;
const USDC = getAddress('0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6');
const USDT = getAddress('0x372325443233fEbaC1F6998aC750276468c83CC6');

describe('PayeeRegistry', async () => {
  const { viem, networkHelpers } = await network.create();
  const wallets = await viem.getWalletClients();
  const pick = (i: number) => {
    const w = wallets[i];
    if (!w) throw new Error(`missing test account ${i}`);
    return w;
  };
  const [vendor, agent, attacker, payout, newPayout, other] = [1, 2, 3, 4, 5, 6].map(pick) as [
    ReturnType<typeof pick>,
    ReturnType<typeof pick>,
    ReturnType<typeof pick>,
    ReturnType<typeof pick>,
    ReturnType<typeof pick>,
    ReturnType<typeof pick>,
  ];
  const PAYOUT = getAddress(payout.account.address);
  const NEW_PAYOUT = getAddress(newPayout.account.address);
  const route = (payTo = PAYOUT, chainId = 133n, token = USDC) => ({ chainId, token, payTo });

  async function deployRegistered() {
    const registry = await viem.deployContract('PayeeRegistry', [DELAY]);
    await registry.write.register(['Studio Hosting', agent.account.address, [route()]], {
      account: vendor.account,
    });
    return { registry };
  }

  describe('register', () => {
    it('stores name, agent and routes and makes them payable at once', async () => {
      const { registry } = await networkHelpers.loadFixture(deployRegistered);
      const [v, routes, pending, eta] = await registry.read.getVendor([vendor.account.address]);
      assert.equal(v.name, 'Studio Hosting');
      assert.equal(v.agent, getAddress(agent.account.address));
      assert.deepEqual(routes, [route()]);
      assert.deepEqual(pending, []);
      assert.equal(eta, 0n);
      assert.equal(await registry.read.isPayable([vendor.account.address, 133n, USDC, PAYOUT]), true);
      assert.equal(await registry.read.isRegistered([vendor.account.address]), true);
    });

    it('emits VendorRegistered', async () => {
      const registry = await viem.deployContract('PayeeRegistry', [DELAY]);
      await viem.assertions.emitWithArgs(
        registry.write.register(['Acme', agent.account.address, [route()]], { account: other.account }),
        registry,
        'VendorRegistered',
        [getAddress(other.account.address), 'Acme', getAddress(agent.account.address)],
      );
    });

    it('cannot register twice (no silent overwrite of routes)', async () => {
      const { registry } = await networkHelpers.loadFixture(deployRegistered);
      await viem.assertions.revertWithCustomError(
        registry.write.register(['Studio Hosting', agent.account.address, [route(NEW_PAYOUT)]], {
          account: vendor.account,
        }),
        registry,
        'AlreadyRegistered',
      );
    });

    it('rejects empty or long names, a zero agent and bad routes', async () => {
      const registry = await viem.deployContract('PayeeRegistry', [DELAY]);
      const a = other.account;
      await viem.assertions.revertWithCustomError(
        registry.write.register(['', agent.account.address, [route()]], { account: a }),
        registry,
        'BadName',
      );
      await viem.assertions.revertWithCustomError(
        registry.write.register(['x'.repeat(65), agent.account.address, [route()]], { account: a }),
        registry,
        'BadName',
      );
      await viem.assertions.revertWithCustomError(
        registry.write.register(['Acme', '0x0000000000000000000000000000000000000000', [route()]], {
          account: a,
        }),
        registry,
        'BadAgent',
      );
      await viem.assertions.revertWithCustomError(
        registry.write.register(['Acme', agent.account.address, []], { account: a }),
        registry,
        'BadRoutes',
      );
      await viem.assertions.revertWithCustomError(
        registry.write.register(
          ['Acme', agent.account.address, [route('0x0000000000000000000000000000000000000000')]],
          {
            account: a,
          },
        ),
        registry,
        'BadRoutes',
      );
      await viem.assertions.revertWithCustomErrorWithArgs(
        registry.write.register(['Acme', agent.account.address, [route(), route(NEW_PAYOUT)]], {
          account: a,
        }),
        registry,
        'DuplicateRoute',
        [133n, USDC],
      );
      const nine = Array.from({ length: 9 }, (_, i) => route(PAYOUT, BigInt(i + 1)));
      await viem.assertions.revertWithCustomError(
        registry.write.register(['Acme', agent.account.address, nine], { account: a }),
        registry,
        'BadRoutes',
      );
    });
  });

  describe('changing the payout address', () => {
    it('a proposed address is not payable until the delay has passed', async () => {
      const { registry } = await networkHelpers.loadFixture(deployRegistered);
      await registry.write.proposeRoutes([[route(NEW_PAYOUT)]], { account: vendor.account });
      const owner = vendor.account.address;

      assert.equal(await registry.read.isPayable([owner, 133n, USDC, NEW_PAYOUT]), false);
      assert.equal(await registry.read.isPayable([owner, 133n, USDC, PAYOUT]), true);

      const [, , pending, eta] = await registry.read.getVendor([owner]);
      assert.deepEqual(pending, [route(NEW_PAYOUT)]);
      assert.equal(eta, BigInt(await networkHelpers.time.latest()) + DELAY);

      await networkHelpers.time.increaseTo(eta - 2n);
      await viem.assertions.revertWithCustomErrorWithArgs(
        registry.write.executeRoutes([owner]),
        registry,
        'TooEarly',
        [eta],
      );

      await networkHelpers.time.increaseTo(eta);
      await registry.write.executeRoutes([owner], { account: other.account });
      assert.equal(await registry.read.isPayable([owner, 133n, USDC, NEW_PAYOUT]), true);
      assert.equal(await registry.read.isPayable([owner, 133n, USDC, PAYOUT]), false);
      const [v, , pendingAfter, etaAfter] = await registry.read.getVendor([owner]);
      assert.deepEqual(pendingAfter, []);
      assert.equal(etaAfter, 0n);
      assert.equal(BigInt(v.routesChangedAt), BigInt(await networkHelpers.time.latest()));
      assert.ok(BigInt(v.routesChangedAt) >= eta);
    });

    it('emits RoutesProposed with the eta, publicly', async () => {
      const { registry } = await networkHelpers.loadFixture(deployRegistered);
      await viem.assertions.emit(
        registry.write.proposeRoutes([[route(NEW_PAYOUT)]], { account: vendor.account }),
        registry,
        'RoutesProposed',
      );
    });

    it('the owner can cancel a pending change', async () => {
      const { registry } = await networkHelpers.loadFixture(deployRegistered);
      await registry.write.proposeRoutes([[route(NEW_PAYOUT)]], { account: vendor.account });
      await registry.write.cancelRoutes({ account: vendor.account });
      await networkHelpers.time.increase(DELAY + 1n);
      await viem.assertions.revertWithCustomError(
        registry.write.executeRoutes([vendor.account.address]),
        registry,
        'NoPendingChange',
      );
      assert.equal(await registry.read.isPayable([vendor.account.address, 133n, USDC, PAYOUT]), true);
    });

    it('a new proposal restarts the wait', async () => {
      const { registry } = await networkHelpers.loadFixture(deployRegistered);
      await registry.write.proposeRoutes([[route(NEW_PAYOUT)]], { account: vendor.account });
      await networkHelpers.time.increase(DELAY - 10n);
      await registry.write.proposeRoutes([[route(getAddress(other.account.address))]], {
        account: vendor.account,
      });
      await networkHelpers.time.increase(20n);
      await viem.assertions.revertWithCustomError(
        registry.write.executeRoutes([vendor.account.address]),
        registry,
        'TooEarly',
      );
    });

    it('supports several chains and tokens at once', async () => {
      const { registry } = await networkHelpers.loadFixture(deployRegistered);
      await registry.write.proposeRoutes([[route(), route(PAYOUT, 133n, USDT), route(NEW_PAYOUT, 84532n)]], {
        account: vendor.account,
      });
      await networkHelpers.time.increase(DELAY);
      await registry.write.executeRoutes([vendor.account.address]);
      const [, routes] = await registry.read.getVendor([vendor.account.address]);
      assert.equal(routes.length, 3);
      assert.equal(await registry.read.isPayable([vendor.account.address, 84532n, USDC, NEW_PAYOUT]), true);
      assert.equal(await registry.read.isPayable([vendor.account.address, 133n, USDT, PAYOUT]), true);
      assert.equal(await registry.read.isPayable([vendor.account.address, 133n, USDT, NEW_PAYOUT]), false);
    });
  });

  describe('who may do what', () => {
    it('the agent key cannot change routes, cancel, or change the agent', async () => {
      const { registry } = await networkHelpers.loadFixture(deployRegistered);
      // The agent is not a registered vendor, so it can only act on its own (empty) record.
      await viem.assertions.revertWithCustomError(
        registry.write.proposeRoutes([[route(NEW_PAYOUT)]], { account: agent.account }),
        registry,
        'NotRegistered',
      );
      await viem.assertions.revertWithCustomError(
        registry.write.setAgent([attacker.account.address], { account: agent.account }),
        registry,
        'NotRegistered',
      );
      await registry.write.proposeRoutes([[route(NEW_PAYOUT)]], { account: vendor.account });
      await viem.assertions.revertWithCustomError(
        registry.write.cancelRoutes({ account: agent.account }),
        registry,
        'NoPendingChange',
      );
    });

    it('an outsider cannot touch a vendor', async () => {
      const { registry } = await networkHelpers.loadFixture(deployRegistered);
      await viem.assertions.revertWithCustomError(
        registry.write.proposeRoutes([[route(attacker.account.address)]], { account: attacker.account }),
        registry,
        'NotRegistered',
      );
      assert.equal(
        await registry.read.isPayable([vendor.account.address, 133n, USDC, attacker.account.address]),
        false,
      );
    });

    it('the owner can rotate the agent key at once', async () => {
      const { registry } = await networkHelpers.loadFixture(deployRegistered);
      await viem.assertions.emitWithArgs(
        registry.write.setAgent([other.account.address], { account: vendor.account }),
        registry,
        'AgentChanged',
        [getAddress(vendor.account.address), getAddress(other.account.address)],
      );
      const [v] = await registry.read.getVendor([vendor.account.address]);
      assert.equal(v.agent, getAddress(other.account.address));
    });

    it('an unregistered owner is never payable', async () => {
      const { registry } = await networkHelpers.loadFixture(deployRegistered);
      assert.equal(await registry.read.isPayable([other.account.address, 133n, USDC, PAYOUT]), false);
      assert.equal(await registry.read.isRegistered([other.account.address]), false);
    });
  });
});
