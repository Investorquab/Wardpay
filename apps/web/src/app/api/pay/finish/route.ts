import { wardpay } from '@/server/app';
import { errorResponse, rateLimit, readJson } from '@/server/http';
import { UserError } from '@/server/services';

/** The payer's wallet signature goes to HSP (finalize, submit). */
export async function POST(request: Request) {
  try {
    rateLimit(request, 'pay', 20);
    const body = (await readJson(request)) as { paymentId?: unknown; signature?: unknown };
    if (typeof body.paymentId !== 'string' || typeof body.signature !== 'string') {
      throw new UserError('paymentId and signature are required');
    }
    return Response.json({ payment: await wardpay().finishPayment(body.paymentId, body.signature) });
  } catch (error) {
    return errorResponse(error);
  }
}
