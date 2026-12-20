import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function pickCoverageColor(pct) {
  if (pct >= 80) return '22C55E';
  if (pct >= 60) return '84CC16';
  if (pct >= 50) return 'EAB308';
  if (pct >= 40) return 'F97316';
  return 'EF4444';
}

export function buildCoverageBadgeJson(pct) {
  return {
    schemaVersion: 1,
    label: 'Coverage',
    message: `${Number(pct.toFixed(1))}%`,
    color: pickCoverageColor(pct),
    namedLogo: 'vitest',
    logoColor: 'white',
  };
}

function main() {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const summaryPath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(rootDir, 'coverage', 'coverage-summary.json');
  const outputPath = process.argv[3]
    ? path.resolve(process.argv[3])
    : path.join(rootDir, 'coverage', 'coverage-badge.json');

  const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
  const total = summary?.total;
  const linesPct = total?.lines?.pct;

  if (typeof linesPct !== 'number' || Number.isNaN(linesPct)) {
    throw new Error(`Invalid coverage summary at ${summaryPath}: missing numeric total.lines.pct`);
  }

  const badge = buildCoverageBadgeJson(linesPct);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(badge, null, 2)}\n`, 'utf8');

  console.log(
    `Generated coverage badge JSON at ${outputPath}: ${badge.message} lines ` +
      `(statements: ${total.statements?.pct}%, functions: ${total.functions?.pct}%, branches: ${total.branches?.pct}%)`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
