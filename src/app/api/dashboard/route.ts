import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getDashboardData } from '@/lib/data-service';
import { apiErrorResponse, requireApiAuth } from '@/lib/http-utils';
import { VENDOR_IDS } from '@/lib/vendors/registry';
import type { SystemFilter, TimeRange } from '@/types';

const VALID_RANGES = new Set<TimeRange>(['24h', '7d', '30d', '365d', 'custom']);
const VALID_SYSTEMS = new Set<SystemFilter>(['all', ...VENDOR_IDS]);

export async function GET(request: Request) {
  const authError = await requireApiAuth(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const rawRange = (searchParams.get('range') ?? '24h') as TimeRange;
    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');
    const hasValidCustom =
      rawRange === 'custom' &&
      Boolean(fromParam) &&
      Boolean(toParam) &&
      !Number.isNaN(new Date(fromParam!).getTime()) &&
      !Number.isNaN(new Date(toParam!).getTime());

    const range: TimeRange =
      rawRange === 'custom'
        ? hasValidCustom
          ? 'custom'
          : '24h'
        : VALID_RANGES.has(rawRange)
          ? rawRange
          : '24h';
    const roomId = searchParams.get('roomId') ?? 'all';
    const rawSystem = (searchParams.get('system') ?? 'all') as SystemFilter;
    const system: SystemFilter = VALID_SYSTEMS.has(rawSystem) ? rawSystem : 'all';

    const payload = await getDashboardData(
      range,
      roomId,
      hasValidCustom ? fromParam : null,
      hasValidCustom ? toParam : null,
      system
    );

    const etagPayload = JSON.stringify({ ...payload, generatedAt: '' });
    const etag = `W/"${createHash('sha1').update(etagPayload).digest('base64url')}"`;

    if (request.headers.get('if-none-match') === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          'Cache-Control': 'private, no-store',
          ETag: etag,
        },
      });
    }

    return NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'private, no-store',
        ETag: etag,
      },
    });
  } catch (err) {
    return apiErrorResponse('api/dashboard', err, 'Erreur serveur');
  }
}
