import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function readJsonIfExists(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function parseVitestThresholds(vitestConfigContent) {
  const blockMatch = vitestConfigContent.match(/thresholds\s*:\s*\{([\s\S]*?)\}/);
  const block = blockMatch ? blockMatch[1] : '';
  const extract = (key) => {
    const m = block.match(new RegExp(`\\b${key}\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)`));
    return m ? Number(m[1]) : null;
  };
  return {
    lines: extract('lines'),
    statements: extract('statements'),
    functions: extract('functions'),
    branches: extract('branches'),
  };
}

function formatOutcomeIcon(outcome) {
  if (outcome === 'success') return '✅ OK';
  if (outcome === 'failure') return '❌ Échec';
  if (outcome === 'cancelled') return '⏹️ Annulé';
  if (outcome === 'skipped') return '⏭️ Ignoré';
  return '—';
}

function formatOutcomeValue(outcome, okLabel, failLabel) {
  if (outcome === 'success') return okLabel;
  if (outcome === 'failure') return failLabel;
  if (outcome === 'cancelled') return 'Annulé';
  if (outcome === 'skipped') return 'Ignoré';
  return 'Non exécuté';
}

function formatCount(n) {
  return typeof n === 'number' ? String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : '?';
}

/**
 * @param {object} [params]
 * @param {Record<string, { total: number; covered: number; pct: number }> | null} [params.coverageTotal]
 * @param {{ lines: number | null; statements: number | null; functions: number | null; branches: number | null }} [params.thresholds]
 * @param {{ secretScan?: { ok: boolean; trackedFilesChecked: number; secretFindings: number } | null; bundle?: { ok: boolean; skipped?: boolean; totalBytes: number; maxTotalBytes: number; chunkCount: number; maxChunkBytes: number; maxChunkPath?: string | null; maxSingleChunkBytes: number } | null } | null} [params.checkCiSummary]
 * @param {Record<string, string | undefined>} [params.steps]
 */
export function buildQualitySummaryMarkdown({
  coverageTotal = null,
  thresholds = { lines: null, statements: null, functions: null, branches: null },
  checkCiSummary = null,
  steps = {},
} = {}) {
  const lines = [];
  lines.push('## 📊 Rapport CI — `quality-and-build`');
  lines.push('');
  lines.push('### Couverture Vitest vs seuils (`vitest.config.mts`)');
  lines.push('');
  lines.push('| Métrique | Résultat atteint | Seuil requis | Marge | Statut |');
  lines.push('| :--- | :---: | :---: | :---: | :---: |');

  const covSpecs = [
    { key: 'lines', label: 'Lines' },
    { key: 'statements', label: 'Statements' },
    { key: 'functions', label: 'Functions' },
    { key: 'branches', label: 'Branches' },
  ];

  for (const spec of covSpecs) {
    const metric = coverageTotal?.[spec.key];
    const threshold = thresholds?.[spec.key];
    const thresholdLabel = typeof threshold === 'number' ? `≥ ${threshold}%` : '—';

    if (metric && typeof metric.pct === 'number') {
      const valueLabel = `${metric.pct.toFixed(2)}% (${formatCount(metric.covered)} / ${formatCount(metric.total)})`;
      const hasThreshold = typeof threshold === 'number';
      const delta = hasThreshold ? metric.pct - threshold : null;
      const marginLabel =
        delta === null ? '—' : `${delta >= 0 ? '+' : ''}${delta.toFixed(2)} pt`;
      const passed = hasThreshold ? metric.pct >= threshold : true;
      lines.push(
        `| **${spec.label}** | ${valueLabel} | ${thresholdLabel} | ${marginLabel} | ${passed ? '✅ OK' : '❌ Échec'} |`
      );
    } else {
      lines.push(
        `| **${spec.label}** | Non disponible | ${thresholdLabel} | — | ${formatOutcomeIcon(steps.coverage)} |`
      );
    }
  }

  lines.push('');
  lines.push('### Qualité, Sécurité & Performance');
  lines.push('');
  lines.push('| Contrôle | Résultat atteint | Seuil / Exigence | Statut |');
  lines.push('| :--- | :--- | :--- | :---: |');

  lines.push(
    `| TypeScript (\`npm run typecheck\`) | ${formatOutcomeValue(steps.typecheck, '0 erreur', 'Erreur(s) TS')} | 0 erreur \`tsc --noEmit\` | ${formatOutcomeIcon(steps.typecheck)} |`
  );
  lines.push(
    `| ESLint (\`npm run lint\`) | ${formatOutcomeValue(steps.lint, '0 erreur', 'Erreur(s) lint')} | 0 erreur ESLint 9 | ${formatOutcomeIcon(steps.lint)} |`
  );
  lines.push(
    `| Build Next.js (\`npm run build\`) | ${formatOutcomeValue(steps.build, 'Build OK', 'Échec build')} | Compilation & pages OK | ${formatOutcomeIcon(steps.build)} |`
  );

  const secretScan = checkCiSummary?.secretScan;
  if (secretScan) {
    const secretVal = `${secretScan.secretFindings} fuite(s) (${formatCount(secretScan.trackedFilesChecked)} fichiers vérifiés)`;
    const secretStatus = secretScan.ok ? '✅ OK' : '❌ Échec';
    lines.push(
      `| Hygiène secrets (\`check:ci\`) | ${secretVal} | 0 secret détecté | ${secretStatus} |`
    );
  } else {
    lines.push(
      `| Hygiène secrets (\`check:ci\`) | ${formatOutcomeValue(steps.checkCi, 'OK', 'Non disponible')} | 0 secret détecté | ${formatOutcomeIcon(steps.checkCi)} |`
    );
  }

  const bundle = checkCiSummary?.bundle;
  if (bundle && !bundle.skipped) {
    const totalMb = bundle.totalBytes / (1024 * 1024);
    const maxTotalMb = bundle.maxTotalBytes / (1024 * 1024);
    const totalOk = bundle.totalBytes <= bundle.maxTotalBytes;
    const totalMargin = maxTotalMb - totalMb;
    lines.push(
      `| Bundle JS client total (\`check:ci\`) | ${totalMb.toFixed(2)} MB (${bundle.chunkCount} chunks) | ≤ ${maxTotalMb.toFixed(2)} MB | ${totalOk ? `✅ OK (−${totalMargin.toFixed(2)} MB)` : `❌ Échec (+${Math.abs(totalMargin).toFixed(2)} MB)`} |`
    );

    const maxChunkKb = bundle.maxChunkBytes / 1024;
    const maxSingleKb = bundle.maxSingleChunkBytes / 1024;
    const maxSingleMb = bundle.maxSingleChunkBytes / (1024 * 1024);
    const chunkOk = bundle.maxChunkBytes <= bundle.maxSingleChunkBytes;
    const chunkName = bundle.maxChunkPath ? ` (\`${path.basename(bundle.maxChunkPath)}\`)` : '';
    lines.push(
      `| Plus gros chunk JS (\`check:ci\`) | ${maxChunkKb.toFixed(1)} KB${chunkName} | ≤ ${maxSingleKb.toFixed(1)} KB (${maxSingleMb.toFixed(2)} MB) | ${chunkOk ? '✅ OK' : '❌ Échec'} |`
    );
  } else {
    lines.push(
      `| Bundle JS client total (\`check:ci\`) | ${bundle?.skipped ? 'Ignoré (.next absent)' : formatOutcomeValue(steps.checkCi, 'OK', 'Non disponible')} | ≤ 6.00 MB | ${bundle?.skipped ? '⏭️ Ignoré' : formatOutcomeIcon(steps.checkCi)} |`
    );
    lines.push(
      `| Plus gros chunk JS (\`check:ci\`) | ${bundle?.skipped ? 'Ignoré (.next absent)' : formatOutcomeValue(steps.checkCi, 'OK', 'Non disponible')} | ≤ 1 228.8 KB (1.20 MB) | ${bundle?.skipped ? '⏭️ Ignoré' : formatOutcomeIcon(steps.checkCi)} |`
    );
  }

  lines.push(
    `| E2E Playwright Démo + WCAG 2.1 AA + Web Vitals | ${formatOutcomeValue(steps.e2e, 'Tous verts', 'Échec E2E')} | 100% verts, 0 violation WCAG AA, DCL < 5 s, CLS ≤ 0.1 | ${formatOutcomeIcon(steps.e2e)} |`
  );
  lines.push(
    `| Audit vulnérabilités global (\`npm audit\`) | ${formatOutcomeValue(steps.auditAll, '0 high/critical', 'Vulnérabilité(s) détectée(s)')} | 0 \`high\` / \`critical\` | ${formatOutcomeIcon(steps.auditAll)} |`
  );
  lines.push(
    `| Audit vulnérabilités prod (\`--omit=dev\`) | ${formatOutcomeValue(steps.auditProd, '0 moderate+', 'Vulnérabilité(s) détectée(s)')} | 0 \`moderate\`+ | ${formatOutcomeIcon(steps.auditProd)} |`
  );
  lines.push('');

  return `${lines.join('\n')}\n`;
}

export function buildPostgresSummaryMarkdown({ steps = {} }) {
  const lines = [];
  lines.push('## 🐘 Rapport CI — `postgres-integration`');
  lines.push('');
  lines.push('| Contrôle | Résultat atteint | Seuil / Exigence | Statut |');
  lines.push('| :--- | :--- | :--- | :---: |');
  lines.push(
    `| Vitest PostgreSQL 16 (\`tests/postgres-integration.test.ts\`) | ${formatOutcomeValue(steps.pgVitest, 'Suite verte', 'Échec intégration')} | 100% verts contre \`postgres:16-alpine\` | ${formatOutcomeIcon(steps.pgVitest)} |`
  );
  lines.push(
    `| Build Next.js (\`npm run build\`) | ${formatOutcomeValue(steps.pgBuild, 'Build OK', 'Échec build')} | Compilation & pages OK | ${formatOutcomeIcon(steps.pgBuild)} |`
  );
  lines.push(
    `| E2E Playwright Live PG (\`npm run test:e2e:postgres\`) | ${formatOutcomeValue(steps.pgE2e, 'Suite verte', 'Échec E2E PG')} | CRUD + backup export/preview/merge OK | ${formatOutcomeIcon(steps.pgE2e)} |`
  );
  lines.push('');
  return `${lines.join('\n')}\n`;
}

function writeOutput(markdown) {
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) {
    appendFileSync(summaryFile, markdown, 'utf8');
  } else {
    process.stdout.write(markdown);
  }
}

function main() {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const modeArg = process.argv.find((a) => a.startsWith('--mode='));
  const mode = modeArg ? modeArg.split('=')[1] : 'quality';

  if (mode === 'postgres') {
    const md = buildPostgresSummaryMarkdown({
      steps: {
        pgVitest: process.env.STEP_PG_VITEST || '',
        pgBuild: process.env.STEP_PG_BUILD || '',
        pgE2e: process.env.STEP_PG_E2E || '',
      },
    });
    writeOutput(md);
    return;
  }

  const vitestConfigPath = path.join(rootDir, 'vitest.config.mts');
  const vitestConfig = existsSync(vitestConfigPath) ? readFileSync(vitestConfigPath, 'utf8') : '';
  const thresholds = parseVitestThresholds(vitestConfig);
  const coverageSummary = readJsonIfExists(path.join(rootDir, 'coverage', 'coverage-summary.json'));
  const checkCiSummary = readJsonIfExists(path.join(rootDir, '.next', 'ci-check-summary.json'));

  const md = buildQualitySummaryMarkdown({
    coverageTotal: coverageSummary?.total ?? null,
    thresholds,
    checkCiSummary,
    steps: {
      typecheck: process.env.STEP_TYPECHECK || '',
      lint: process.env.STEP_LINT || '',
      coverage: process.env.STEP_COVERAGE || '',
      build: process.env.STEP_BUILD || '',
      checkCi: process.env.STEP_CHECK_CI || '',
      e2e: process.env.STEP_E2E || '',
      auditAll: process.env.STEP_AUDIT_ALL || '',
      auditProd: process.env.STEP_AUDIT_PROD || '',
    },
  });
  writeOutput(md);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
