import { expect, test } from '@playwright/test';
import { attachStrictRuntimeGuards, E2E_PASSWORD, loginViaUi } from './helpers';

test.describe('Authentication UI & Dynamic i18n (Demo Mode)', () => {
  let guards: ReturnType<typeof attachStrictRuntimeGuards>;

  test.beforeEach(async ({ page }) => {
    guards = attachStrictRuntimeGuards(page);
    await guards.init();
  });

  test.afterEach(async () => {
    await guards.assertClean();
  });

  test('redirects unauthenticated users to /login, rejects wrong password, logs in and logs out', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.locator('#password')).toBeVisible();
    await expect(page.getByText(/v0\.1\.0/)).toBeVisible();

    // Wrong password stays on /login and shows an error banner
    await page.locator('#password').fill('wrong-password-123');
    await page.getByRole('button', { name: 'Open dashboard' }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText(/Invalid password|incorrect/i)).toBeVisible();

    // Valid password opens the dashboard
    await loginViaUi(page, E2E_PASSWORD);
    await expect(page.getByText('Demo Mode').first()).toBeVisible();

    // Logout button redirects back to /login and revokes access to /
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);

    await page.goto('/');
    await expect(page).toHaveURL(/\/login/);
  });

  test('switches language dynamically (EN -> FR -> reload -> EN) via lazy-loaded i18n chunks', async ({
    page,
  }) => {
    await loginViaUi(page, E2E_PASSWORD);

    const langSelect = page.locator('select[aria-label="Select language"]');
    await expect(langSelect).toBeVisible();

    await langSelect.selectOption('fr');

    const navFr = page.getByRole('navigation', { name: 'Navigation principale' });
    await expect(navFr).toBeVisible();
    await expect(navFr.getByRole('button', { name: /Énergie & Coûts/ })).toBeVisible();
    await expect(navFr.getByRole('button', { name: /Volets & Stores/ })).toBeVisible();
    await expect(navFr.getByRole('button', { name: /Systèmes/ })).toBeVisible();

    // Persists across full SSR/client reload
    await page.reload();
    const navFrAfterReload = page.getByRole('navigation', { name: 'Navigation principale' });
    await expect(navFrAfterReload.getByRole('button', { name: /Énergie & Coûts/ })).toBeVisible();

    // Switch back to English
    await page.locator('select[aria-label="Sélectionner la langue"]').selectOption('en');
    const navEn = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(navEn.getByRole('button', { name: 'Energy & Costs' })).toBeVisible();
  });
});
