import { actor, wardpay } from '@/server/app';
import { errorResponse } from '@/server/http';

/** A company's settings: its approved vendors, and its team wallets (visible to the team only). */
export async function GET(request: Request, ctx: RouteContext<'/api/payers/[id]'>) {
  try {
    const { id } = await ctx.params;
    const wallet = actor(request);
    const p = wardpay().payers;
    const payer = p.assertCanUse(id, wallet);
    const member = p.isMember(id, wallet);
    return Response.json(
      {
        payer: { ...payer, member },
        vendors: p.vendors(id),
        members: member ? p.members(id) : null,
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
