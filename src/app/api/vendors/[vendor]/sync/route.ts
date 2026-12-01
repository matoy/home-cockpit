import { NextResponse } from 'next/server';
import { localizedApiError, translateApiMessage } from '@/lib/api-i18n';
import { apiErrorResponse, requireApiAuth } from '@/lib/http-utils';
import { getVendorServerPluginBySlug } from '@/lib/services/vendors';
import { getVendorBySlug } from '@/lib/vendors/registry';

/**
 * Route générique permettant de synchroniser n'importe quel fournisseur déclaré
 * dans `VENDOR_REGISTRY` et `VENDOR_SERVER_PLUGINS` sans route dédiée.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ vendor: string }> }
) {
  const authError = await requireApiAuth(request);
  if (authError) return authError;

  const { vendor: rawVendor } = await context.params;
  const meta = getVendorBySlug(rawVendor);
  const plugin = getVendorServerPluginBySlug(rawVendor);

  if (!meta || !plugin) {
    return localizedApiError(request, 'api.unknownVendor', 404);
  }

  try {
    const result = await plugin.syncDevices();
    return NextResponse.json({ ok: true, vendor: meta.id, ...result });
  } catch (err) {
    return apiErrorResponse(
      `api/vendors/${meta.slug}/sync`,
      err,
      translateApiMessage(request, 'api.syncFailed')
    );
  }
}
