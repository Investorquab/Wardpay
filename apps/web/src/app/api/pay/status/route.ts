import { wardpay } from '@/server/app';
import { errorResponse, rateLimit } from '@/server/http';
import { UserError } from '@/server/services';

export async function GET(request: Request) {
  try {
    rateLimit(request, 'status', 120);
    const id = new URL(request.url).searchParams.get('paymentId');
    if (!id) throw new UserError('paymentId is required');
    return Response.json({ payment: await wardpay().refreshPayment(id) });
  } catch (error) {
    return errorResponse(error);
  }
}
