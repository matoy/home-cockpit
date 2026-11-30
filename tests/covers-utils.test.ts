import { describe, expect, it } from 'vitest';
import { doesCoverCountInBadge, extractCoverSummary } from '@/lib/covers-utils';

describe('covers-utils: doesCoverCountInBadge & extractCoverSummary', () => {
  it('counts open and partial covers by default, and closed and partial covers when inverted', () => {
    expect(doesCoverCountInBadge('open')).toBe(true);
    expect(doesCoverCountInBadge('partial')).toBe(true);
    expect(doesCoverCountInBadge('closed')).toBe(false);
    expect(doesCoverCountInBadge('unknown')).toBe(false);

    expect(doesCoverCountInBadge('open', false)).toBe(true);
    expect(doesCoverCountInBadge('closed', false)).toBe(false);

    expect(doesCoverCountInBadge('open', true)).toBe(false);
    expect(doesCoverCountInBadge('partial', true)).toBe(true);
    expect(doesCoverCountInBadge('closed', true)).toBe(true);
    expect(doesCoverCountInBadge('unknown', true)).toBe(false);
  });

  it('extracts Somfy io cover states, RTS unidirectional, and Tuya tubular motors', () => {
    const somfyClosed = extractCoverSummary(
      {
        name: 'Volet Salon',
        primaryVendor: 'somfy',
        tuyaCategory: 'RollerShutter',
        category: 'other',
        lastBatteryPct: null,
        lastRawStatus: [
          { code: 'somfy:uiClass', value: 'RollerShutter' },
          { code: 'somfy:protocol', value: 'io' },
          { code: 'core:ClosureState', value: 100 },
        ],
      },
      'fr'
    );
    expect(somfyClosed?.state).toBe('closed');
    expect(somfyClosed?.openPct).toBe(0);

    const somfyPartial = extractCoverSummary(
      {
        name: 'Volet Chambre',
        primaryVendor: 'somfy',
        tuyaCategory: 'RollerShutter',
        category: 'other',
        lastBatteryPct: null,
        lastRawStatus: [
          { code: 'somfy:uiClass', value: 'RollerShutter' },
          { code: 'somfy:protocol', value: 'io' },
          { code: 'core:ClosureState', value: 45 },
        ],
      },
      'fr'
    );
    expect(somfyPartial?.state).toBe('partial');
    expect(somfyPartial?.openPct).toBe(55);

    const somfyRts = extractCoverSummary(
      {
        name: 'Store RTS',
        primaryVendor: 'somfy',
        tuyaCategory: 'Awning',
        category: 'other',
        lastBatteryPct: null,
        lastRawStatus: [
          { code: 'somfy:uiClass', value: 'Awning' },
          { code: 'somfy:protocol', value: 'RTS' },
        ],
      },
      'fr'
    );
    expect(somfyRts?.state).toBe('unknown');
    expect(somfyRts?.unidirectional).toBe(true);

    const tuyaOpen = extractCoverSummary(
      {
        name: 'Volet Bureau',
        primaryVendor: 'tuya',
        tuyaCategory: 'cl',
        category: 'other',
        lastBatteryPct: null,
        lastRawStatus: [{ code: 'percent_state', value: 0 }],
      },
      'fr'
    );
    expect(tuyaOpen?.state).toBe('open');
    expect(tuyaOpen?.openPct).toBe(100);
  });
});
