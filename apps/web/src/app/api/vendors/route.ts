import { wardpay } from '@/server/app';
import { errorResponse } from '@/server/http';

export async function GET() {
  try {
    return Response.json({ vendors: wardpay().approvedVendors() });
  } catch (error) {
    return errorResponse(error);
  }
}
