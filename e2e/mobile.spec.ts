import { expect, test } from '@playwright/test';
import { attachStrictRuntimeGuards, loginViaApi } from './helpers';

test.describe('Responsive Mobile Smoke (390x844, Demo Mode)', () => {
  let guards: ReturnType<typeof attachStrictRuntimeGuards>;

  test.beforeEach(async ({ page }) => {
    guards = attachStrictRuntimeGuards(page);
    await guards.init();
    await loginViaApi(page);
  });

  test.afterEach(async () => {
    await guards.assertClean();
  });

  test('renders overview, energy, devices list/search, rooms, and systems without horizontal overflow', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Home Cockpit' })).toBeVisible();

    const checkNoOverflow = async (label: string) => {
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(
        overflow.scrollWidth,
        `Horizontal overflow detected on ${label}: ${overflow.scrollWidth} > ${overflow.innerWidth}`
      ).toBeLessThanOrEqual(overflow.innerWidth + 2);
    };

    await checkNoOverflow('Overview');

    const nav = page.getByRole('navigation', { name: 'Main navigation' });

    await nav.getByRole('button', { name: 'Energy & Costs' }).click();
    await expect(page.getByRole('button', { name: /Export CSV/ })).toBeVisible();
    await checkNoOverflow('Energy & Costs');

    await nav.getByRole('button', { name: /Devices/ }).click();
    const search = page.getByPlaceholder('Search (name, IP, MAC, room, system, DP...)');
    await expect(search).toBeVisible();
    await search.fill('Salon');
    await checkNoOverflow('Devices');
    await search.fill('');

    await nav.getByRole('button', { name: /Rooms/ }).click();
    await expect(page.getByRole('button', { name: 'Create room' })).toBeVisible();
    await checkNoOverflow('Rooms');

    await nav.getByRole('button', { name: /Systems/ }).click();
    await expect(page.getByRole('button', { name: 'Sync all' })).toBeVisible();
    await checkNoOverflow('Systems');
  });
});
