import { actor, wardpay } from '@/server/app';
import { config } from '@/server/config';
import { errorResponse } from '@/server/http';

/** One company's approved vendors. */
export async function GET(request: Request) {
  try {
    const payer = new URL(request.url).searchParams.get('payer') ?? config().payerId;
    const wp = wardpay();
    wp.payers.assertCanUse(payer, actor(request));
    return Response.json({ vendors: wp.payers.vendors(payer) });
  } catch (error) {
    return errorResponse(error);
  }
}
