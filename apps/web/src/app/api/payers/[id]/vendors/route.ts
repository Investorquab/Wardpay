import { actor, wardpay } from '@/server/app';
import { viemChainAccess } from '@/server/chain';
import { config } from '@/server/config';
import { assertSameOrigin, errorResponse, rateLimit, readJson, usdToCents } from '@/server/http';
import { UserError } from '@/server/services';

/**
 * Approve a vendor (by its registry owner address) with a per-invoice limit, or remove one.
 * Only the company's own wallets may do this. A vendor must be registered on chain to be approved.
 */
export async function POST(request: Request, ctx: RouteContext<'/api/payers/[id]/vendors'>) {
  try {
    rateLimit(request, 'manage', 30);
    assertSameOrigin(request);
    const { id } = await ctx.params;
    const p = wardpay().payers;
    p.assertCanManage(id, actor(request));
    const body = (await readJson(request)) as { owner?: unknown; maxUsd?: unknown; remove?: unknown };
    if (typeof body.owner !== 'string') throw new UserError('owner is required');
    if (body.remove === true) {
      p.removeVendor(id, body.owner);
    } else {
      const cents = usdToCents(body.maxUsd);
      const vendor = await viemChainAccess(config())
        .readVendor(body.owner as `0x${string}`)
        .catch(() => {
          throw new UserError('Couldn’t read the payee registry right now. Try again.', 503);
        });
      if (!vendor) throw new UserError('That address has no vendor in the payee registry.', 404);
      p.approveVendor(id, body.owner, vendor.name, cents);
    }
    return Response.json({ vendors: p.vendors(id) });
  } catch (error) {
    return errorResponse(error);
  }
}
