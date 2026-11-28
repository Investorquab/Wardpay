import { wardpay } from '@/server/app';
import { errorResponse, rateLimit, readJson } from '@/server/http';

/** Vendors' billing agents POST signed terms here. The answer says whether the invoice will be paid. */
export async function POST(request: Request) {
  try {
    rateLimit(request, 'terms', 30);
    const invoice = await wardpay().intake(await readJson(request), 'agent');
    // Whoever can't sign as the vendor only learns that the signature failed, not the other checks.
    const signature = invoice.checks.find((c) => c.code === 'SIGNATURE');
    if (!signature?.ok) {
      return Response.json(
        {
          invoice: {
            id: invoice.id,
            invoiceId: invoice.invoiceId,
            ok: false,
            status: invoice.status,
            refusal: signature ?? invoice.refusal,
          },
        },
        { status: 422 },
      );
    }
    return Response.json({ invoice }, { status: invoice.ok ? 201 : 422 });
  } catch (error) {
    return errorResponse(error);
  }
}
