import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

function runGit(command: string): string {
  try {
    return execSync(command, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function readPackageVersion(): string {
  try {
    const raw = fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === 'string' && parsed.version.trim() ? parsed.version.trim() : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

const appVersion = process.env.NEXT_PUBLIC_APP_VERSION || readPackageVersion();
const rawSha =
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.GITHUB_SHA ||
  process.env.NEXT_PUBLIC_GIT_COMMIT_SHA ||
  runGit('git rev-parse --short HEAD');
const commitSha = rawSha ? rawSha.slice(0, 7) : 'dev';
const commitDate =
  process.env.NEXT_PUBLIC_GIT_COMMIT_DATE ||
  runGit('git show -s --format=%cI HEAD') ||
  new Date().toISOString();

// Le header Content-Security-Policy avec nonce par requête est injecté dynamiquement par `src/proxy.ts`.
const securityHeaders = [
  { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ['pg'],
  env: {
    NEXT_PUBLIC_APP_VERSION: appVersion,
    NEXT_PUBLIC_GIT_COMMIT_SHA: commitSha,
    NEXT_PUBLIC_GIT_COMMIT_DATE: commitDate,
  },
  experimental: {
    optimizePackageImports: ['lucide-react', 'recharts'],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
