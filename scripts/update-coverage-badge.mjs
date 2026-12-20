import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const BADGE_START = '<!-- coverage-badge:start -->';
const BADGE_END = '<!-- coverage-badge:end -->';

export function pickCoverageColor(pct) {
  if (pct >= 80) return '22C55E';
  if (pct >= 60) return '84CC16';
  if (pct >= 50) return 'EAB308';
  if (pct >= 40) return 'F97316';
  return 'EF4444';
}

export function formatCoverageBadge(pct) {
  const formatted = Number(pct.toFixed(1));
  const color = pickCoverageColor(pct);
  return `[![Test Coverage](https://img.shields.io/badge/Coverage-${formatted}%25-${color}?logo=vitest&logoColor=white)](vitest.config.mts)`;
}

export function replaceCoverageBadge(readmeContent, pct) {
  const startIdx = readmeContent.indexOf(BADGE_START);
  const endIdx = readmeContent.indexOf(BADGE_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Missing ${BADGE_START} ... ${BADGE_END} markers in README.md`);
  }
  const badge = formatCoverageBadge(pct);
  return (
    readmeContent.slice(0, startIdx) +
    `${BADGE_START}${badge}${BADGE_END}` +
    readmeContent.slice(endIdx + BADGE_END.length)
  );
}

function main() {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const summaryPath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(rootDir, 'coverage', 'coverage-summary.json');
  const readmePath = process.argv[3]
    ? path.resolve(process.argv[3])
    : path.join(rootDir, 'README.md');

  const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
  const total = summary?.total;
  const linesPct = total?.lines?.pct;

  if (typeof linesPct !== 'number' || Number.isNaN(linesPct)) {
    throw new Error(`Invalid coverage summary at ${summaryPath}: missing numeric total.lines.pct`);
  }

  const currentReadme = readFileSync(readmePath, 'utf8');
  const updatedReadme = replaceCoverageBadge(currentReadme, linesPct);

  if (updatedReadme !== currentReadme) {
    writeFileSync(readmePath, updatedReadme, 'utf8');
    console.log(
      `Updated README.md coverage badge: ${Number(linesPct.toFixed(1))}% lines ` +
        `(statements: ${total.statements?.pct}%, functions: ${total.functions?.pct}%, branches: ${total.branches?.pct}%)`
    );
  } else {
    console.log(
      `README.md coverage badge already up to date: ${Number(linesPct.toFixed(1))}% lines`
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
