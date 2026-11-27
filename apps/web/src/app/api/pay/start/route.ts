import { actor, wardpay } from '@/server/app';
import { assertSameOrigin, errorResponse, rateLimit, readJson } from '@/server/http';
import { UserError } from '@/server/services';

/** Re-check everything, ask HSP to prepare the payment, and return exactly what the payer signs. */
export async function POST(request: Request) {
  try {
    rateLimit(request, 'pay', 20);
    assertSameOrigin(request);
    const body = (await readJson(request)) as { invoiceId?: unknown; payer?: unknown };
    if (typeof body.invoiceId !== 'string' || typeof body.payer !== 'string') {
      throw new UserError('invoiceId and payer are required');
    }
    return Response.json(await wardpay().startPayment(body.invoiceId, body.payer, actor(request)));
  } catch (error) {
    return errorResponse(error);
  }
}
