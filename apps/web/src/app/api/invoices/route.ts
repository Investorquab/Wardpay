import { actor, wardpay } from '@/server/app';
import { config } from '@/server/config';
import { errorResponse } from '@/server/http';

/** One company's invoices. Open companies: anyone. Private ones: their signed-in wallets. */
export async function GET(request: Request) {
  try {
    const payer = new URL(request.url).searchParams.get('payer') ?? config().payerId;
    const wp = wardpay();
    wp.payers.assertCanUse(payer, actor(request));
    return Response.json({ invoices: wp.invoices(payer) }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}
