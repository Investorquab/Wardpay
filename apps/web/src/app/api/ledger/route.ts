import { actor, wardpay } from '@/server/app';
import { config } from '@/server/config';
import { errorResponse } from '@/server/http';

/** One company's ledger as CSV, for accounting. */
export async function GET(request: Request) {
  try {
    const payer = new URL(request.url).searchParams.get('payer') ?? config().payerId;
    const wp = wardpay();
    wp.payers.assertCanUse(payer, actor(request));
    return new Response(wp.ledgerCsv(payer), {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="wardpay-ledger.csv"',
        'cache-control': 'no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
