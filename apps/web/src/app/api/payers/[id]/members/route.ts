import { actor, wardpay } from '@/server/app';
import { assertSameOrigin, errorResponse, rateLimit, readJson } from '@/server/http';
import { UserError } from '@/server/services';

/** Add or remove a team wallet. Only the company's own wallets may do this. */
export async function POST(request: Request, ctx: RouteContext<'/api/payers/[id]/members'>) {
  try {
    rateLimit(request, 'manage', 30);
    assertSameOrigin(request);
    const { id } = await ctx.params;
    const p = wardpay().payers;
    p.assertCanManage(id, actor(request));
    const body = (await readJson(request)) as { wallet?: unknown; remove?: unknown };
    if (typeof body.wallet !== 'string') throw new UserError('wallet is required');
    if (body.remove === true) p.removeMember(id, body.wallet);
    else p.addMember(id, body.wallet);
    return Response.json({ members: p.members(id) });
  } catch (error) {
    return errorResponse(error);
  }
}
