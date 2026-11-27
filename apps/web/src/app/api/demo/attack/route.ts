import { isAddressEqual } from 'viem';
import { actor, termsDomain, wardpay } from '@/server/app';
import { viemChainAccess } from '@/server/chain';
import { config } from '@/server/config';
import { ATTACKS, type AttackId, demoKeys, runAttack } from '@/server/demo';
import { assertSameOrigin, errorResponse, rateLimit, readJson } from '@/server/http';
import { UserError } from '@/server/services';

export async function GET() {
  return Response.json({ enabled: demoKeys() !== null, attacks: ATTACKS });
}

/** Runs one attack (or a genuine invoice) through the normal intake. Demo deployments only. */
export async function POST(request: Request) {
  try {
    rateLimit(request, 'demo', 20);
    assertSameOrigin(request);
    const keys = demoKeys();
    if (!keys) throw new UserError('The demo is not set up on this server.', 404);
    const body = (await readJson(request)) as { kind?: unknown; payer?: unknown };
    const kind = ATTACKS.find((a) => a.id === body.kind)?.id as AttackId | undefined;
    if (!kind) throw new UserError('unknown attack');
    const cfg = config();
    const payerId = typeof body.payer === 'string' ? body.payer : cfg.payerId;
    wardpay().payers.assertCanUse(payerId, actor(request));
    const vendor = await viemChainAccess(cfg).readVendor(keys.vendorOwner);
    const route = vendor?.routes.find(
      (r) => r.chainId === cfg.payChainId && isAddressEqual(r.token, cfg.payToken),
    );
    if (!route) throw new UserError('The demo vendor is not registered on chain yet.', 409);
    return Response.json(await runAttack(wardpay(), cfg, termsDomain(), keys, kind, route.payTo, payerId));
  } catch (error) {
    return errorResponse(error);
  }
}
