import { actor, wardpay } from '@/server/app';
import { errorResponse } from '@/server/http';

/** Who is signed in, and which companies they can open. */
export async function GET(request: Request) {
  try {
    const wallet = actor(request);
    return Response.json(
      { wallet, payers: wardpay().payers.list(wallet) },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
