import { expect, test } from '@playwright/test';
import { attachStrictRuntimeGuards, E2E_PASSWORD, loginViaUi } from './helpers';

test.describe('Real PostgreSQL End-to-End Persistence', () => {
  let guards: ReturnType<typeof attachStrictRuntimeGuards>;

  test.beforeEach(async ({ page }) => {
    guards = attachStrictRuntimeGuards(page);
    await guards.init();
    page.on('dialog', (dialog) => {
      void dialog.accept();
    });
  });

  test.afterEach(async () => {
    await guards.assertClean();
  });

  test('persists room CRUD, manual device CRUD, and live backup export/preview across reloads', async ({
    page,
  }) => {
    await loginViaUi(page, E2E_PASSWORD);
    await expect(page.getByText('Live Mode').first()).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Main navigation' });

    // 1. Create room and verify persistence across reload
    await nav.getByRole('button', { name: /Rooms/ }).click();
    await page.getByPlaceholder('e.g. Laundry, Garage...').fill('PG E2E Room');
    await page.getByRole('button', { name: 'Create room' }).click();
    await expect(page.getByText('PG E2E Room', { exact: true }).first()).toBeVisible();

    await page.reload();
    await nav.getByRole('button', { name: /Rooms/ }).click();
    await expect(page.getByText('PG E2E Room', { exact: true }).first()).toBeVisible();

    // 2. Create manual device assigned to PG E2E Room and verify persistence across reload
    await nav.getByRole('button', { name: /Devices/ }).click();
    await page.getByRole('button', { name: 'Add manual device' }).click();
    await page.getByPlaceholder('e.g. Living Room Nest Mini, Chromecast...').fill('PG E2E Sensor');
    await page.getByRole('button', { name: 'Create device' }).click();

    const search = page.getByPlaceholder('Search (name, IP, MAC, room, system, DP...)');
    await search.fill('PG E2E Sensor');
    await expect(page.getByText('PG E2E Sensor').first()).toBeVisible();

    await page.reload();
    await nav.getByRole('button', { name: /Devices/ }).click();
    await page.getByPlaceholder('Search (name, IP, MAC, room, system, DP...)').fill('PG E2E Sensor');
    await expect(page.getByText('PG E2E Sensor').first()).toBeVisible();

    // 3. Export live Gzip backup and run dry-run preview against real DB (in Setup Guide)
    await nav.getByRole('button', { name: 'Setup Guide' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download backup (.json.gz)' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.json\.gz$/i);

    const backupPath = await download.path();
    expect(backupPath).toBeTruthy();
    await page.locator('#backup-import-file').setInputFiles(backupPath!);
    await expect(page.getByText(/Exported on .* \(Live\)/i)).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole('button', { name: 'Merge archive' }).click();
    await expect(page.getByText(/Import fusionné effectué/i)).toBeVisible({
      timeout: 15_000,
    });

    // 4. Clean up device and room and verify deletion persists across reload
    await nav.getByRole('button', { name: /Devices/ }).click();
    await page.getByPlaceholder('Search (name, IP, MAC, room, system, DP...)').fill('PG E2E Sensor');
    await page.locator('button[title="Delete this manual device"]:visible').first().click();
    await expect(page.locator('table').getByText('PG E2E Sensor')).toHaveCount(0);

    await nav.getByRole('button', { name: /Rooms/ }).click();
    const roomHeading = page.getByText('PG E2E Room', { exact: true }).first();
    const roomCard = roomHeading.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
    await roomCard.getByTitle('Delete room').click();
    await expect(page.getByText('PG E2E Room', { exact: true })).toHaveCount(0);

    await page.reload();
    await nav.getByRole('button', { name: /Rooms/ }).click();
    await expect(page.getByText('PG E2E Room', { exact: true })).toHaveCount(0);
  });
});
