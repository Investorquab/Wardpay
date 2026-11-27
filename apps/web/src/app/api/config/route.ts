import { config } from '@/server/config';
import { demoKeys } from '@/server/demo';

/** Public, non-secret settings the browser needs. */
export async function GET() {
  const c = config();
  return Response.json({
    registryChainId: c.registryChainId,
    registryAddress: c.registryAddress,
    rpcUrl: c.rpcUrl,
    explorerUrl: c.explorerUrl,
    payChainId: c.payChainId,
    payToken: c.payToken,
    payExplorerUrl: c.payExplorerUrl,
    hspMode: c.hspMode,
    merchantName: c.merchantName,
    payerId: c.payerId,
    payerName: c.payerName,
    payerOpen: c.payerOpen,
    demoEnabled: Boolean(c.demoAttackerKey),
    demoVendorOwner: demoKeys()?.vendorOwner ?? null,
  });
}
