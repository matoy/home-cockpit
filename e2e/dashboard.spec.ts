import { expect, test } from '@playwright/test';

test.describe('Home Cockpit Dashboard (Demo Mode)', () => {
  let pageErrors: string[] = [];

  test.beforeEach(async ({ page }) => {
    pageErrors = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    await page.addInitScript(() => {
      const store = window as unknown as { __cspViolations?: string[] };
      store.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (ev) => {
        store.__cspViolations?.push(`${ev.violatedDirective}:${ev.blockedURI || ev.sample || 'inline'}`);
      });
    });

    const res = await page.request.post('/api/auth/login', {
      data: { password: 'e2e-demo-password' },
    });
    expect(res.ok()).toBeTruthy();
  });

  test.afterEach(async ({ page }) => {
    expect(pageErrors).toEqual([]);
    const cspViolations = await page.evaluate(
      () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? []
    );
    expect(cspViolations).toEqual([]);
  });

  test('loads overview with grouped navigation and 14 tabs', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Home Cockpit' })).toBeVisible();
    await expect(page.getByText('Demo Mode').first()).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(nav).toBeVisible();
    await expect(nav.getByText('Monitoring', { exact: true })).toBeVisible();
    await expect(nav.getByText('Equipment', { exact: true })).toBeVisible();
    await expect(nav.getByText('Setup', { exact: true })).toBeVisible();

    const expectedTabs = [
      'Overview',
      'Health',
      'Energy & Costs',
      'Climate',
      'Openings',
      'Shutters & Blinds',
      'HVAC & Heat Pumps',
      'Security & Sensors',
      'Automations',
      'Devices',
      'Rooms',
      'Systems',
      'kWh Tariffs',
      'Setup Guide',
    ];
    for (const label of expectedTabs) {
      await expect(nav.getByRole('button', { name: new RegExp(label) })).toBeVisible();
    }

    // Config/Setup count badges are green while alerts/state badges use amber (warning) and rose (critical)
    await expect(nav.getByRole('button', { name: /Devices/ }).locator('[data-badge-tone="emerald"]')).toBeVisible();
    await expect(nav.getByRole('button', { name: /Rooms/ }).locator('[data-badge-tone="emerald"]')).toBeVisible();
    await expect(nav.getByRole('button', { name: /Systems/ }).locator('[data-badge-tone="emerald"]')).toBeVisible();
    await expect(nav.getByRole('button', { name: /Automations/ }).locator('[data-badge-tone="emerald"]')).toBeVisible();

    const openingsWarningBadge = nav
      .getByRole('button', { name: /Openings/ })
      .locator('[data-badge-tone="amber"]');
    if (await openingsWarningBadge.isVisible()) {
      await expect(openingsWarningBadge).toHaveClass(/text-amber-300/);
    }
    const coversWarningBadge = nav
      .getByRole('button', { name: /Shutters & Blinds/ })
      .locator('[data-badge-tone="amber"]');
    if (await coversWarningBadge.isVisible()) {
      await expect(coversWarningBadge).toHaveClass(/text-amber-300/);
    }
    const hvacWarningBadge = nav
      .getByRole('button', { name: /HVAC & Heat Pumps/ })
      .locator('[data-badge-tone="amber"]');
    if (await hvacWarningBadge.isVisible()) {
      await expect(hvacWarningBadge).toHaveClass(/text-amber-300/);
    }

    const footer = page.locator('footer');
    await expect(footer).toBeVisible();
    await expect(footer).toContainText(/v0\.1\.0/);
  });

  test('navigates across updated Lot 1-3 tabs and triggers Systems Sync all', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Main navigation' });

    await nav.getByRole('button', { name: /Health/ }).click();
    await expect(page.getByText('Overall Health')).toBeVisible();
    await expect(page.getByText(/Low Batteries/)).toBeVisible();

    await nav.getByRole('button', { name: 'Energy & Costs' }).click();
    await expect(page.getByRole('button', { name: /Export CSV/ })).toBeVisible();

    await nav.getByRole('button', { name: 'Climate' }).click();
    await expect(page.getByText('Climate Statistics by Room')).toBeVisible();
    await expect(page.getByRole('button', { name: /Export CSV/ })).toBeVisible();
    await expect(page.getByText('Connectivity & Batteries')).toBeVisible();

    await nav.getByRole('button', { name: /Openings/ }).click();
    await expect(page.getByText('Connectivity & Batteries')).toBeVisible();
    await expect(page.getByText('Openings & Events Log')).toBeVisible();

    await nav.getByRole('button', { name: /Shutters & Blinds/ }).click();
    await expect(page.getByText('Health & Signal')).toHaveCount(0);
    await expect(page.getByText('Shutters & Cloud Commands Log')).toBeVisible();
    const badgeToggle = page.getByRole('button', { name: /Badge: if (open|closed)/ }).first();
    if (await badgeToggle.isVisible()) {
      const initialLabel = await badgeToggle.innerText();
      await badgeToggle.click();
      await expect(
        page.getByRole('button', {
          name: initialLabel.includes('open') ? /Badge: if closed/ : /Badge: if open/,
        }).first()
      ).toBeVisible();
      // Restore initial state
      await page
        .getByRole('button', {
          name: initialLabel.includes('open') ? /Badge: if closed/ : /Badge: if open/,
        })
        .first()
        .click();
    }

    await nav.getByRole('button', { name: /HVAC & Heat Pumps/ }).click();
    await expect(page.getByText('HVAC & Heat Pump Event Log')).toBeVisible();

    await nav.getByRole('button', { name: /Security & Sensors/ }).click();
    await expect(page.getByText('Connectivity & Batteries')).toBeVisible();
    await expect(page.getByText('Security & Sensors Event Log')).toBeVisible();

    await page.getByRole('button', { name: 'Custom' }).click();
    await expect(page.getByText('Quick ranges')).toBeVisible();
    await page.keyboard.press('Escape');

    await nav.getByRole('button', { name: 'kWh Tariffs' }).click();
    await expect(page.getByText('EDF Tempo Plan', { exact: true })).toBeVisible();

    await nav.getByRole('button', { name: /Systems/ }).click();
    const syncAllButton = page.getByRole('button', { name: 'Sync all' });
    await expect(syncAllButton).toBeVisible();
    await syncAllButton.click();
    await expect(page.getByText(/system\(s\) synced successfully|Sync finished/)).toBeVisible({
      timeout: 15_000,
    });
  });

  test('persists active tab and time range in URL across page reloads', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Main navigation' });

    await nav.getByRole('button', { name: 'Climate' }).click();
    await page.getByRole('button', { name: '7 days' }).click();

    await expect(page).toHaveURL(/tab=climate/);
    await expect(page).toHaveURL(/range=7d/);

    await page.reload();

    await expect(page).toHaveURL(/tab=climate/);
    await expect(page).toHaveURL(/range=7d/);
    await expect(page.getByText('Climate Statistics by Room')).toBeVisible();
  });

  test('toggles light/dark theme and persists selection across reloads via SSR cookie', async ({
    page,
  }) => {
    await page.goto('/');

    const html = page.locator('html');
    await expect(html).toHaveClass(/\bdark\b/);

    const toggle = page.getByTestId('theme-toggle');
    await toggle.click();
    await expect(html).toHaveClass(/\blight\b/);

    await page.reload();
    await expect(html).toHaveClass(/\blight\b/);

    await page.getByTestId('theme-toggle').click();
    await expect(html).toHaveClass(/\bdark\b/);
  });
});
