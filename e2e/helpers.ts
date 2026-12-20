import { expect, type Page } from '@playwright/test';

export const E2E_PASSWORD = 'e2e-demo-password';

export function attachStrictRuntimeGuards(page: Page) {
  const pageErrors: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  return {
    async init() {
      await page.addInitScript(() => {
        const store = window as unknown as { __cspViolations?: string[] };
        store.__cspViolations = [];
        document.addEventListener('securitypolicyviolation', (ev) => {
          store.__cspViolations?.push(
            `${ev.violatedDirective}:${ev.blockedURI || ev.sample || 'inline'}`
          );
        });
      });
    },
    async assertClean() {
      expect(pageErrors).toEqual([]);
      const cspViolations = await page.evaluate(
        () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? []
      );
      expect(cspViolations).toEqual([]);
    },
  };
}

export async function loginViaApi(page: Page, password = E2E_PASSWORD) {
  const res = await page.request.post('/api/auth/login', {
    data: { password },
  });
  expect(res.ok()).toBeTruthy();
}

export async function loginViaUi(page: Page, password = E2E_PASSWORD) {
  await page.goto('/login');
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Open dashboard' }).click();
  await expect(page).toHaveURL(/\/(\?|$)/);
  await expect(page.getByRole('heading', { name: 'Home Cockpit' })).toBeVisible();
}
