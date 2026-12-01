import { NextResponse } from 'next/server';
import { localizedApiError } from '@/lib/api-i18n';
import {
  bulkMergeDevices,
  bulkToggleDeviceSystemTag,
  mergeDevices,
  toggleDeviceSystemTag,
  unlinkDeviceVendor,
} from '@/lib/data-service';
import { apiErrorResponse, requireApiAuth } from '@/lib/http-utils';
import { isValidVendorId } from '@/lib/vendors/registry';

export async function POST(request: Request) {
  const authError = await requireApiAuth(request);
  if (authError) return authError;

  try {
    const body = (await request.json()) as {
      action?: string;
      deviceId?: string;
      deviceIds?: unknown;
      vendor?: string;
      enabled?: boolean;
      targetDeviceId?: string;
      sourceDeviceId?: string;
      pairs?: unknown;
    };

    if (body.action === 'toggle_system') {
      if (!body.deviceId || !isValidVendorId(body.vendor) || typeof body.enabled !== 'boolean') {
        return localizedApiError(request, 'api.invalidPayload', 400);
      }
      const device = await toggleDeviceSystemTag({
        deviceId: body.deviceId,
        vendor: body.vendor,
        enabled: body.enabled,
      });
      if (!device) {
        return localizedApiError(request, 'api.deviceNotFound', 404);
      }
      return NextResponse.json({ device });
    }

    if (body.action === 'bulk_toggle_system') {
      const deviceIds = Array.isArray(body.deviceIds)
        ? body.deviceIds
            .filter((id): id is string => typeof id === 'string')
            .map((id) => id.trim())
            .filter(Boolean)
        : [];
      if (
        deviceIds.length === 0 ||
        !isValidVendorId(body.vendor) ||
        typeof body.enabled !== 'boolean'
      ) {
        return localizedApiError(request, 'api.invalidPayload', 400);
      }
      const result = await bulkToggleDeviceSystemTag({
        deviceIds,
        vendor: body.vendor,
        enabled: body.enabled,
      });
      return NextResponse.json(result);
    }

    if (body.action === 'merge') {
      if (!body.targetDeviceId || !body.sourceDeviceId) {
        return localizedApiError(request, 'api.invalidPayload', 400);
      }
      const device = await mergeDevices({
        targetDeviceId: body.targetDeviceId,
        sourceDeviceId: body.sourceDeviceId,
      });
      if (!device) {
        return localizedApiError(request, 'api.deviceNotFound', 404);
      }
      return NextResponse.json({ device });
    }

    if (body.action === 'bulk_merge') {
      const pairs = Array.isArray(body.pairs)
        ? body.pairs
            .filter(
              (item): item is { targetDeviceId: string; sourceDeviceId: string } =>
                Boolean(
                  item &&
                    typeof item === 'object' &&
                    typeof (item as { targetDeviceId?: unknown }).targetDeviceId === 'string' &&
                    typeof (item as { sourceDeviceId?: unknown }).sourceDeviceId === 'string'
                )
            )
            .map((item) => ({
              targetDeviceId: item.targetDeviceId.trim(),
              sourceDeviceId: item.sourceDeviceId.trim(),
            }))
            .filter((item) => item.targetDeviceId && item.sourceDeviceId)
        : [];
      if (pairs.length === 0) {
        return localizedApiError(request, 'api.invalidPayload', 400);
      }
      const result = await bulkMergeDevices({ pairs });
      return NextResponse.json(result);
    }

    return localizedApiError(request, 'api.invalidRequest', 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur liaison multi-systèmes';
    const status = message.includes('principal') || message.includes('même') ? 400 : 500;
    return apiErrorResponse('api/devices/links POST', err, 'Erreur liaison multi-systèmes', status);
  }
}

export async function DELETE(request: Request) {
  const authError = await requireApiAuth(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const deviceId = searchParams.get('deviceId');
    const vendor = searchParams.get('vendor');

    if (!deviceId || !isValidVendorId(vendor)) {
      return localizedApiError(request, 'api.invalidPayload', 400);
    }

    const device = await unlinkDeviceVendor({ deviceId, vendor });
    if (!device) {
      return localizedApiError(request, 'api.deviceNotFound', 404);
    }
    return NextResponse.json({ device });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur dissociation système';
    const status = message.includes('principal') || message.includes('dernier') ? 400 : 500;
    return apiErrorResponse('api/devices/links DELETE', err, 'Erreur dissociation système', status);
  }
}
