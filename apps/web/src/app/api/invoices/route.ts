import { wardpay } from '@/server/app';
import { errorResponse } from '@/server/http';

export async function GET() {
  try {
    return Response.json({ invoices: wardpay().invoices() });
  } catch (error) {
    return errorResponse(error);
  }
}
