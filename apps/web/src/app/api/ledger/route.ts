import { wardpay } from '@/server/app';
import { errorResponse } from '@/server/http';

/** The ledger as CSV, for accounting. */
export async function GET() {
  try {
    return new Response(wardpay().ledgerCsv(), {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="wardpay-ledger.csv"',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
