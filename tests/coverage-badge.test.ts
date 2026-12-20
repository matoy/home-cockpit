import { describe, expect, it } from 'vitest';
import {
  buildCoverageBadgeJson,
  pickCoverageColor,
} from '../scripts/update-coverage-badge.mjs';

describe('update-coverage-badge', () => {
  it('picks Shields.io hex colors by coverage thresholds', () => {
    expect(pickCoverageColor(80)).toBe('22C55E');
    expect(pickCoverageColor(95.4)).toBe('22C55E');
    expect(pickCoverageColor(60)).toBe('84CC16');
    expect(pickCoverageColor(79.9)).toBe('84CC16');
    expect(pickCoverageColor(50)).toBe('EAB308');
    expect(pickCoverageColor(59.9)).toBe('EAB308');
    expect(pickCoverageColor(40)).toBe('F97316');
    expect(pickCoverageColor(49.9)).toBe('F97316');
    expect(pickCoverageColor(39.9)).toBe('EF4444');
    expect(pickCoverageColor(0)).toBe('EF4444');
  });

  it('builds a valid Shields.io endpoint v1 JSON payload', () => {
    expect(buildCoverageBadgeJson(91.16)).toEqual({
      schemaVersion: 1,
      label: 'Coverage',
      message: '91.2%',
      color: '22C55E',
      namedLogo: 'vitest',
      logoColor: 'white',
    });

    expect(buildCoverageBadgeJson(100)).toEqual({
      schemaVersion: 1,
      label: 'Coverage',
      message: '100%',
      color: '22C55E',
      namedLogo: 'vitest',
      logoColor: 'white',
    });
  });
});
