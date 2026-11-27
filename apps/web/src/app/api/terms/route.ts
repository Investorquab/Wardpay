import { wardpay } from '@/server/app';
import { errorResponse, rateLimit, readJson } from '@/server/http';

/** Vendors' billing agents POST signed terms here. The answer says whether the invoice will be paid. */
export async function POST(request: Request) {
  try {
    rateLimit(request, 'terms', 30);
    const invoice = await wardpay().intake(await readJson(request), 'agent');
    return Response.json({ invoice }, { status: invoice.ok ? 201 : 422 });
  } catch (error) {
    return errorResponse(error);
  }
}
