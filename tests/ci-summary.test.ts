import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPostgresSummaryMarkdown,
  buildQualitySummaryMarkdown,
  parseVitestThresholds,
} from '../scripts/write-ci-summary.mjs';

describe('CI Job Summary report generator', () => {
  it('parses coverage thresholds directly from vitest.config.mts', () => {
    const content = readFileSync(path.resolve(process.cwd(), 'vitest.config.mts'), 'utf8');
    const thresholds = parseVitestThresholds(content);
    expect(thresholds).toEqual({
      lines: 95,
      statements: 90,
      functions: 90,
      branches: 75,
    });
  });

  it('builds quality summary tables with passing coverage, bundle metrics, and step outcomes', () => {
    const md = buildQualitySummaryMarkdown({
      coverageTotal: {
        lines: { total: 10446, covered: 10068, pct: 96.38 },
        statements: { total: 11482, covered: 10775, pct: 93.84 },
        functions: { total: 1291, covered: 1232, pct: 95.42 },
        branches: { total: 12080, covered: 9796, pct: 81.09 },
      },
      thresholds: { lines: 95, statements: 90, functions: 90, branches: 75 },
      checkCiSummary: {
        secretScan: { ok: true, trackedFilesChecked: 266, secretFindings: 0 },
        bundle: {
          ok: true,
          skipped: false,
          totalBytes: 2110.2 * 1024,
          maxTotalBytes: 6 * 1024 * 1024,
          chunkCount: 40,
          maxChunkBytes: 408.8 * 1024,
          maxChunkPath: '.next/static/chunks/main.js',
          maxSingleChunkBytes: 1.2 * 1024 * 1024,
        },
      },
      steps: {
        typecheck: 'success',
        lint: 'success',
        coverage: 'success',
        build: 'success',
        checkCi: 'success',
        e2e: 'success',
        auditAll: 'success',
        auditProd: 'success',
      },
    });

    expect(md).toContain('| **Lines** | 96.38% (10 068 / 10 446) | ≥ 95% | +1.38 pt | ✅ OK |');
    expect(md).toContain('| **Statements** | 93.84% (10 775 / 11 482) | ≥ 90% | +3.84 pt | ✅ OK |');
    expect(md).toContain('| **Functions** | 95.42% (1 232 / 1 291) | ≥ 90% | +5.42 pt | ✅ OK |');
    expect(md).toContain('| **Branches** | 81.09% (9 796 / 12 080) | ≥ 75% | +6.09 pt | ✅ OK |');
    expect(md).toContain('0 fuite(s) (266 fichiers vérifiés)');
    expect(md).toContain('2.06 MB (40 chunks)');
    expect(md).toContain('408.8 KB (`main.js`)');
    expect(md).not.toContain('❌ Échec');
  });

  it('flags failing coverage, over-budget bundle, secret leaks, and skipped steps accurately', () => {
    const md = buildQualitySummaryMarkdown({
      coverageTotal: {
        lines: { total: 100, covered: 92, pct: 92 },
        statements: { total: 100, covered: 91, pct: 91 },
        functions: { total: 100, covered: 88, pct: 88 },
        branches: { total: 100, covered: 70, pct: 70 },
      },
      thresholds: { lines: 95, statements: 90, functions: 90, branches: 75 },
      checkCiSummary: {
        secretScan: { ok: false, trackedFilesChecked: 100, secretFindings: 2 },
        bundle: {
          ok: false,
          skipped: false,
          totalBytes: 7 * 1024 * 1024,
          maxTotalBytes: 6 * 1024 * 1024,
          chunkCount: 12,
          maxChunkBytes: 1.5 * 1024 * 1024,
          maxChunkPath: '.next/static/chunks/heavy.js',
          maxSingleChunkBytes: 1.2 * 1024 * 1024,
        },
      },
      steps: {
        typecheck: 'success',
        lint: 'failure',
        coverage: 'failure',
        build: 'skipped',
        checkCi: 'failure',
        e2e: 'skipped',
        auditAll: 'failure',
        auditProd: 'skipped',
      },
    });

    expect(md).toContain('| **Lines** | 92.00% (92 / 100) | ≥ 95% | -3.00 pt | ❌ Échec |');
    expect(md).toContain('2 fuite(s) (100 fichiers vérifiés)');
    expect(md).toContain('7.00 MB (12 chunks)');
    expect(md).toContain('❌ Échec (+1.00 MB)');
    expect(md).toContain('1536.0 KB (`heavy.js`)');
    expect(md).toContain('⏭️ Ignoré');
  });

  it('builds PostgreSQL integration summary table cleanly', () => {
    const okMd = buildPostgresSummaryMarkdown({
      steps: { pgVitest: 'success', pgBuild: 'success', pgE2e: 'success' },
    });
    expect(okMd).toContain('postgres-integration');
    expect(okMd).toContain('Suite verte');
    expect(okMd).not.toContain('❌ Échec');

    const failMd = buildPostgresSummaryMarkdown({
      steps: { pgVitest: 'failure', pgBuild: 'skipped', pgE2e: 'skipped' },
    });
    expect(failMd).toContain('Échec intégration');
    expect(failMd).toContain('⏭️ Ignoré');
  });
});
