import { wardpay } from '@/server/app';

/**
 * One invoice by its Wardpay id. The id is a random UUID returned only to the vendor that sent it
 * and shown to the company's inbox, so it works as a private link (the vendor agent's `check`).
 */
import { errorResponse } from '@/server/http';

export async function GET(_request: Request, ctx: RouteContext<'/api/invoices/[id]'>) {
  try {
    const { id } = await ctx.params;
    return Response.json({ invoice: wardpay().invoice(id) });
  } catch (error) {
    return errorResponse(error);
  }
}
