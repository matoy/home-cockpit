import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.gz',
  '.zip',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.pdf',
  '.mp4',
]);

const SKIP_FILES = new Set(['package-lock.json', '.env.example']);

const SECRET_RULES = [
  {
    name: 'Private Key',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
  },
  {
    name: 'GitHub Classic Token',
    regex: /\bghp_[A-Za-z0-9]{30,}\b/,
  },
  {
    name: 'GitHub Fine-Grained Token',
    regex: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/,
  },
  {
    name: 'Google API Key',
    regex: /\bAIzaSy[A-Za-z0-9_-]{30,}\b/,
  },
  {
    name: 'AWS Access Key ID',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    name: 'Slack Token',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/,
  },
  {
    name: 'Stripe Live Secret Key',
    regex: /\bsk_live_[A-Za-z0-9]{20,}\b/,
  },
];

function writeSummaryJson(summary) {
  const outPath = path.join(process.cwd(), '.next', 'ci-check-summary.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
}

function runSecretScan() {
  const raw = execSync('git ls-files', { encoding: 'utf8' });
  const files = raw
    .split(/\r?\n/)
    .map((f) => f.trim())
    .filter(Boolean);

  const findings = [];
  for (const relPath of files) {
    if (SKIP_FILES.has(path.basename(relPath))) continue;
    const ext = path.extname(relPath).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) continue;

    let content;
    try {
      content = fs.readFileSync(relPath, 'utf8');
    } catch {
      continue;
    }

    for (const rule of SECRET_RULES) {
      if (rule.regex.test(content)) {
        findings.push(`${relPath} (${rule.name})`);
      }
    }
  }

  if (findings.length > 0) {
    console.error('[check:ci] Secret hygiene scan FAILED:');
    for (const f of findings) {
      console.error(`  - ${f}`);
    }
    return {
      ok: false,
      trackedFilesChecked: files.length,
      secretFindings: findings.length,
      findings,
    };
  }

  console.log(`[check:ci] Secret hygiene scan OK (${files.length} tracked files checked).`);
  return {
    ok: true,
    trackedFilesChecked: files.length,
    secretFindings: 0,
    findings: [],
  };
}

function walkJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsFiles(fullPath, out);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      const size = fs.statSync(fullPath).size;
      out.push({ path: path.relative(process.cwd(), fullPath), size });
    }
  }
  return out;
}

function runBundleBudgetCheck() {
  const MAX_TOTAL_BYTES = 6 * 1024 * 1024;
  const MAX_SINGLE_CHUNK_BYTES = 1.2 * 1024 * 1024;

  const chunksDir = path.join(process.cwd(), '.next', 'static', 'chunks');
  if (!fs.existsSync(chunksDir)) {
    console.log('[check:ci] Skipping bundle budget check (.next/static/chunks not found).');
    return {
      ok: true,
      skipped: true,
      totalBytes: 0,
      maxTotalBytes: MAX_TOTAL_BYTES,
      chunkCount: 0,
      maxChunkBytes: 0,
      maxChunkPath: null,
      maxSingleChunkBytes: MAX_SINGLE_CHUNK_BYTES,
      errors: [],
    };
  }

  const chunks = walkJsFiles(chunksDir).sort((a, b) => b.size - a.size);
  const totalBytes = chunks.reduce((sum, c) => sum + c.size, 0);
  const maxChunk = chunks[0];

  console.log(
    `[check:ci] Client JS bundle: ${(totalBytes / 1024).toFixed(1)} KB total across ${chunks.length} chunks.`
  );
  console.log('[check:ci] Top 5 chunks:');
  for (const c of chunks.slice(0, 5)) {
    console.log(`  - ${(c.size / 1024).toFixed(1)} KB  ${c.path}`);
  }

  const errors = [];
  if (totalBytes > MAX_TOTAL_BYTES) {
    errors.push(
      `Total JS ${(totalBytes / (1024 * 1024)).toFixed(2)} MB exceeds budget ${(MAX_TOTAL_BYTES / (1024 * 1024)).toFixed(2)} MB`
    );
  }
  if (maxChunk && maxChunk.size > MAX_SINGLE_CHUNK_BYTES) {
    errors.push(
      `Largest chunk ${maxChunk.path} (${(maxChunk.size / 1024).toFixed(1)} KB) exceeds budget ${(MAX_SINGLE_CHUNK_BYTES / 1024).toFixed(1)} KB`
    );
  }

  if (errors.length > 0) {
    console.error('[check:ci] Bundle budget check FAILED:');
    for (const e of errors) {
      console.error(`  - ${e}`);
    }
    return {
      ok: false,
      skipped: false,
      totalBytes,
      maxTotalBytes: MAX_TOTAL_BYTES,
      chunkCount: chunks.length,
      maxChunkBytes: maxChunk?.size ?? 0,
      maxChunkPath: maxChunk?.path ?? null,
      maxSingleChunkBytes: MAX_SINGLE_CHUNK_BYTES,
      errors,
    };
  }

  console.log('[check:ci] Bundle budget check OK.');
  return {
    ok: true,
    skipped: false,
    totalBytes,
    maxTotalBytes: MAX_TOTAL_BYTES,
    chunkCount: chunks.length,
    maxChunkBytes: maxChunk?.size ?? 0,
    maxChunkPath: maxChunk?.path ?? null,
    maxSingleChunkBytes: MAX_SINGLE_CHUNK_BYTES,
    errors: [],
  };
}

const secretScan = runSecretScan();
if (!secretScan.ok) {
  writeSummaryJson({ secretScan, bundle: null });
  process.exit(1);
}

const bundle = runBundleBudgetCheck();
writeSummaryJson({ secretScan, bundle });
if (!bundle.ok) {
  process.exit(1);
}
