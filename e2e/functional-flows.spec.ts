import { expect, test } from '@playwright/test';
import { attachStrictRuntimeGuards, loginViaApi } from './helpers';

test.describe('Full Functional E2E Flows (Demo Mode)', () => {
  let guards: ReturnType<typeof attachStrictRuntimeGuards>;

  test.beforeEach(async ({ page }) => {
    guards = attachStrictRuntimeGuards(page);
    await guards.init();
    await loginViaApi(page);
    page.on('dialog', (dialog) => {
      void dialog.accept();
    });
  });

  test.afterEach(async () => {
    await guards.assertClean();
  });

  test('visits previously untested tabs (Automations, Devices, Rooms, Setup Guide) and asserts strict nav badges', async ({
    page,
  }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Main navigation' });

    // Strict emerald count badges on Setup/Automations tabs
    await expect(
      nav.getByRole('button', { name: /Devices/ }).locator('[data-badge-tone="emerald"]')
    ).toBeVisible();
    await expect(
      nav.getByRole('button', { name: /Rooms/ }).locator('[data-badge-tone="emerald"]')
    ).toBeVisible();
    await expect(
      nav.getByRole('button', { name: /Systems/ }).locator('[data-badge-tone="emerald"]')
    ).toBeVisible();
    await expect(
      nav.getByRole('button', { name: /Automations/ }).locator('[data-badge-tone="emerald"]')
    ).toBeVisible();

    // Strict alert badge check: demo dataset must surface at least one warning or critical pill
    const alertBadges = nav.locator('[data-badge-tone="amber"], [data-badge-tone="rose"]');
    expect(await alertBadges.count()).toBeGreaterThan(0);
    await expect(alertBadges.first()).toBeVisible();

    await nav.getByRole('button', { name: /Automations/ }).click();
    await expect(page.getByText('Tuya Scenarios & Automations')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sync Tuya scenarios' })).toBeVisible();

    await nav.getByRole('button', { name: /Devices/ }).click();
    await expect(
      page.getByPlaceholder('Search (name, IP, MAC, room, system, DP...)')
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add manual device' })).toBeVisible();

    await nav.getByRole('button', { name: /Rooms/ }).click();
    await expect(page.getByText('Add a room')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create room' })).toBeVisible();

    await nav.getByRole('button', { name: 'Setup Guide' }).click();
    await expect(page.getByText(/Linky Meter \/ Conso API/)).toBeVisible();
  });

  test('applies a CustomRangePicker preset and verifies URL bounds + period shift controls', async ({
    page,
  }) => {
    await page.goto('/');

    await page.getByRole('button', { name: 'Custom' }).click();
    await expect(page.getByText('Quick ranges')).toBeVisible();

    await page.getByRole('button', { name: 'Last 7 days' }).click();

    await expect(page).toHaveURL(/range=custom/);
    await expect(page).toHaveURL(/from=/);
    await expect(page).toHaveURL(/to=/);
    await expect(page.getByRole('button', { name: 'Previous period' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next period' })).toBeVisible();
  });

  test('renders Recharts SVGs and downloads CSV on Energy & Costs, plus Gzip backup export and dry-run preview on Systems', async ({
    page,
  }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Main navigation' });

    await nav.getByRole('button', { name: 'Energy & Costs' }).click();
    await expect(page.locator('svg.recharts-surface').first()).toBeVisible();

    const csvDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export CSV/ }).click();
    const csvDownload = await csvDownloadPromise;
    expect(csvDownload.suggestedFilename()).toMatch(/\.csv$/i);

    await nav.getByRole('button', { name: 'Setup Guide' }).click();
    await expect(page.getByText('Compressed Backup & Restore (.json.gz)')).toBeVisible();

    const backupDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download backup (.json.gz)' }).click();
    const backupDownload = await backupDownloadPromise;
    expect(backupDownload.suggestedFilename()).toMatch(/\.json\.gz$/i);

    const backupPath = await backupDownload.path();
    expect(backupPath).toBeTruthy();

    await page.locator('#backup-import-file').setInputFiles(backupPath!);
    await expect(page.getByText(/Exported on .* \(Demo\)/i)).toBeVisible({ timeout: 15_000 });
  });

  test('creates and deletes a room and a manual device via the UI', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Main navigation' });

    // Room CRUD
    await nav.getByRole('button', { name: /Rooms/ }).click();
    await page.getByPlaceholder('e.g. Laundry, Garage...').fill('E2E Test Room');
    await page.getByRole('button', { name: 'Create room' }).click();

    const roomHeading = page.getByText('E2E Test Room', { exact: true }).first();
    await expect(roomHeading).toBeVisible();

    const roomCard = roomHeading.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
    await roomCard.getByTitle('Delete room').click();
    await expect(page.getByText('E2E Test Room', { exact: true })).toHaveCount(0);

    // Manual device CRUD
    await nav.getByRole('button', { name: /Devices/ }).click();
    await page.getByRole('button', { name: 'Add manual device' }).click();
    await page.getByPlaceholder('e.g. Living Room Nest Mini, Chromecast...').fill('E2E Test Sensor');
    await page.getByRole('button', { name: 'Create device' }).click();

    const search = page.getByPlaceholder('Search (name, IP, MAC, room, system, DP...)');
    await search.fill('E2E Test Sensor');
    await expect(page.getByText('E2E Test Sensor').first()).toBeVisible();

    const deleteBtn = page.locator('button[title="Delete this manual device"]:visible').first();
    await deleteBtn.click();
    await expect(page.locator('table').getByText('E2E Test Sensor')).toHaveCount(0);
  });

  test('displays Tuya motion/presence detectors, blue active nav badge, Security activity chart, and Devices category filter', async ({
    page,
  }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Main navigation' });

    // Blue active badge on Security & Sensors for active demo mmWave radar
    await expect(
      nav.getByRole('button', { name: /Security & Sensors/ }).locator('[data-badge-tone="sky"]')
    ).toBeVisible();

    // Compact Overview Motion & Presence summary strip
    await expect(page.getByText('Motion & Presence', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Open Security' }).click();

    // Security & Sensors filter + enriched cards + Recharts activity chart
    await page.getByRole('button', { name: 'Motion / Presence (2)' }).click();
    await expect(page.getByText('PIR Entrée').first()).toBeVisible();
    await expect(page.getByText('Présence Bureau').first()).toBeVisible();
    await expect(page.getByText(/mmWave Radar \+ PIR/).first()).toBeVisible();
    await expect(page.getByText('Presence detected').first()).toBeVisible();
    await expect(page.getByText('Motion & Presence Activity')).toBeVisible();
    await expect(page.locator('svg.recharts-surface').first()).toBeVisible();

    // Devices category filter for motion detectors
    await nav.getByRole('button', { name: /Devices/ }).click();
    await page.getByRole('button', { name: 'Motion / Presence (2)' }).click();
    await expect(page.getByText('Radar Présence Bureau').first()).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(2);

    // Reset category filter back to All
    await page
      .getByText('Category:', { exact: true })
      .locator('..')
      .getByRole('button', { name: /^All \(\d+\)$/ })
      .click();
    await expect(page.locator('tbody tr').nth(2)).toBeVisible();
    const allRows = await page.locator('tbody tr').count();
    expect(allRows).toBeGreaterThan(2);
  });
});
