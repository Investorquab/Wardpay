import { wardpay } from '@/server/app';
import { errorResponse } from '@/server/http';

export async function GET(_request: Request, ctx: RouteContext<'/api/invoices/[id]'>) {
  try {
    const { id } = await ctx.params;
    return Response.json({ invoice: wardpay().invoice(id) });
  } catch (error) {
    return errorResponse(error);
  }
}
