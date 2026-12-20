import { describe, expect, it } from 'vitest';
import {
  formatCoverageBadge,
  pickCoverageColor,
  replaceCoverageBadge,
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

  it('formats the badge markdown with rounded percentages', () => {
    expect(formatCoverageBadge(51.89)).toBe(
      '[![Test Coverage](https://img.shields.io/badge/Coverage-51.9%25-EAB308?logo=vitest&logoColor=white)](vitest.config.mts)'
    );
    expect(formatCoverageBadge(100)).toBe(
      '[![Test Coverage](https://img.shields.io/badge/Coverage-100%25-22C55E?logo=vitest&logoColor=white)](vitest.config.mts)'
    );
  });

  it('replaces the badge between markers idempotently', () => {
    const input = [
      '# Title',
      '<!-- coverage-badge:start -->old<!-- coverage-badge:end -->',
      'Body',
    ].join('\n');

    const once = replaceCoverageBadge(input, 51.89);
    const twice = replaceCoverageBadge(once, 51.89);

    expect(once).toBe(
      [
        '# Title',
        '<!-- coverage-badge:start -->[![Test Coverage](https://img.shields.io/badge/Coverage-51.9%25-EAB308?logo=vitest&logoColor=white)](vitest.config.mts)<!-- coverage-badge:end -->',
        'Body',
      ].join('\n')
    );
    expect(twice).toBe(once);
  });

  it('throws when markers are missing or inverted', () => {
    expect(() => replaceCoverageBadge('# No markers', 50)).toThrow(
      /Missing <!-- coverage-badge:start -->/
    );
    expect(() =>
      replaceCoverageBadge('<!-- coverage-badge:end --><!-- coverage-badge:start -->', 50)
    ).toThrow(/Missing <!-- coverage-badge:start -->/);
  });
});
