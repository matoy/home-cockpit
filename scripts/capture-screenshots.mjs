import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const PORT = 3101;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const OUT_DIR = path.join(process.cwd(), 'docs', 'screenshots');

async function waitForServer(url, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server did not respond on ${url} within ${timeoutMs}ms`);
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });

  const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
  const server = spawn(process.execPath, [nextBin, 'start', '-p', String(PORT), '-H', '127.0.0.1'], {
    stdio: 'ignore',
    env: {
      ...process.env,
      DATABASE_URL: '',
      APP_PASSWORD: 'e2e-demo-password',
      AUTH_OIDC_ISSUER: '',
      AUTH_OIDC_CLIENT_ID: '',
      AUTH_OIDC_CLIENT_SECRET: '',
    },
  });

  try {
    await waitForServer(`${BASE_URL}/login`);

    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'en-US',
        colorScheme: 'dark',
      });
      const page = await context.newPage();

      const authRes = await page.request.post(`${BASE_URL}/api/auth/login`, {
        data: { password: 'e2e-demo-password' },
      });
      if (!authRes.ok()) {
        throw new Error(`Demo login failed: ${authRes.status()}`);
      }

      await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(OUT_DIR, 'overview-dark.png'), fullPage: false });

      const nav = page.getByRole('navigation', { name: 'Main navigation' });

      await nav.getByRole('button', { name: 'Energy & Costs' }).click();
      await page.locator('.recharts-wrapper svg').first().waitFor({ state: 'visible', timeout: 10_000 });
      await page.evaluate(() => window.scrollTo(0, 290));
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(OUT_DIR, 'energy-dark.png'), fullPage: false });
      await page.evaluate(() => window.scrollTo(0, 0));

      await nav.getByRole('button', { name: 'Climate' }).click();
      await page.locator('.recharts-wrapper svg').first().waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(OUT_DIR, 'climate-dark.png'), fullPage: false });

      await nav.getByRole('button', { name: /Shutters & Blinds/ }).click();
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(OUT_DIR, 'covers-dark.png'), fullPage: false });

      await nav.getByRole('button', { name: /Security & Sensors/ }).click();
      await page.locator('.recharts-wrapper svg').first().waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(OUT_DIR, 'security-dark.png'), fullPage: false });

      await nav.getByRole('button', { name: /kWh Tariffs/ }).click();
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(OUT_DIR, 'tariffs-dark.png'), fullPage: false });

      await nav.getByRole('button', { name: 'Overview' }).click();
      await page.waitForTimeout(500);
      await page.getByTestId('theme-toggle').click();
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(OUT_DIR, 'overview-light.png'), fullPage: false });
    } finally {
      await browser.close();
    }
  } finally {
    server.kill('SIGTERM');
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
