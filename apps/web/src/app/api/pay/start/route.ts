import { wardpay } from '@/server/app';
import { errorResponse, rateLimit, readJson } from '@/server/http';
import { UserError } from '@/server/services';

/** Re-check everything, ask HSP to prepare the payment, and return exactly what the payer signs. */
export async function POST(request: Request) {
  try {
    rateLimit(request, 'pay', 20);
    const body = (await readJson(request)) as { invoiceId?: unknown; payer?: unknown };
    if (typeof body.invoiceId !== 'string' || typeof body.payer !== 'string') {
      throw new UserError('invoiceId and payer are required');
    }
    return Response.json(await wardpay().startPayment(body.invoiceId, body.payer));
  } catch (error) {
    return errorResponse(error);
  }
}
