import { NextResponse } from 'next/server';
import { localizedApiError, translateApiMessage } from '@/lib/api-i18n';
import { apiErrorResponse, requireApiAuth } from '@/lib/http-utils';
import { getVendorServerPluginBySlug } from '@/lib/services/vendors';
import { getVendorBySlug } from '@/lib/vendors/registry';

/**
 * Route générique de déconnexion pour tout fournisseur implémentant `disconnect()`.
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

  if (!plugin.disconnect) {
    return localizedApiError(request, 'api.invalidRequest', 400);
  }

  try {
    await plugin.disconnect();
    return NextResponse.json({ ok: true, vendor: meta.id });
  } catch (err) {
    return apiErrorResponse(
      `api/vendors/${meta.slug}/disconnect`,
      err,
      translateApiMessage(request, 'api.invalidRequest')
    );
  }
}
