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

  it('replaces an existing pure Markdown badge idempotently', () => {
    const input = [
      '# Title',
      '[![Test Coverage](https://img.shields.io/badge/Coverage-12.3%25-EF4444?logo=vitest&logoColor=white)](vitest.config.mts)',
      'Body',
    ].join('\n');

    const once = replaceCoverageBadge(input, 51.89);
    const twice = replaceCoverageBadge(once, 51.89);

    expect(once).toBe(
      [
        '# Title',
        '[![Test Coverage](https://img.shields.io/badge/Coverage-51.9%25-EAB308?logo=vitest&logoColor=white)](vitest.config.mts)',
        'Body',
      ].join('\n')
    );
    expect(twice).toBe(once);
  });

  it('strips legacy HTML comment wrappers when updating the badge', () => {
    const input = [
      '# Title',
      '<!-- coverage-badge:start -->[![Test Coverage](https://img.shields.io/badge/Coverage-51.8%25-EAB308?logo=vitest&logoColor=white)](vitest.config.mts)<!-- coverage-badge:end -->',
      'Body',
    ].join('\n');

    expect(replaceCoverageBadge(input, 62.4)).toBe(
      [
        '# Title',
        '[![Test Coverage](https://img.shields.io/badge/Coverage-62.4%25-84CC16?logo=vitest&logoColor=white)](vitest.config.mts)',
        'Body',
      ].join('\n')
    );
  });

  it('throws when no Test Coverage badge is found', () => {
    expect(() => replaceCoverageBadge('# No badge here', 50)).toThrow(
      /Missing Test Coverage badge in README\.md/
    );
  });
});
