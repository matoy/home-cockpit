import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { attachStrictRuntimeGuards, E2E_PASSWORD, loginViaUi } from './helpers';

async function collectSeriousA11yViolations(page: Page, contextLabel: string): Promise<string[]> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();

  return results.violations
    .filter((v) => v.impact === 'critical' || v.impact === 'serious')
    .map(
      (v) =>
        `${contextLabel} [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s), first: ${v.nodes[0]?.target.join(' ')})`
    );
}

test.describe('Accessibility (WCAG 2.1 AA) & Web Vitals Smoke', () => {
  let guards: ReturnType<typeof attachStrictRuntimeGuards>;

  test.beforeEach(async ({ page }) => {
    guards = attachStrictRuntimeGuards(page);
    await guards.init();
  });

  test.afterEach(async () => {
    await guards.assertClean();
  });

  test('has zero critical/serious WCAG 2.1 AA violations across key routes and tabs', async ({
    page,
  }) => {
    const allViolations: string[] = [];

    await page.goto('/login');
    await expect(page.getByRole('button', { name: 'Open dashboard' })).toBeVisible();
    allViolations.push(...(await collectSeriousA11yViolations(page, '/login')));

    await loginViaUi(page, E2E_PASSWORD);
    allViolations.push(...(await collectSeriousA11yViolations(page, 'Overview (dark)')));

    const themeBtn = page.getByRole('button', { name: /Switch to light mode|light mode/i }).first();
    if (await themeBtn.isVisible().catch(() => false)) {
      await themeBtn.click();
      allViolations.push(...(await collectSeriousA11yViolations(page, 'Overview (light)')));
      const darkBtn = page.getByRole('button', { name: /Switch to dark mode|dark mode/i }).first();
      if (await darkBtn.isVisible().catch(() => false)) {
        await darkBtn.click();
      }
    }

    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const tabsToCheck: Array<{ label: RegExp; name: string }> = [
      { label: /Energy & Costs/, name: 'Energy & Costs' },
      { label: /Climate/, name: 'Climate' },
      { label: /Rooms/, name: 'Rooms' },
      { label: /Devices/, name: 'Devices' },
      { label: /Setup Guide/, name: 'Setup Guide' },
    ];

    for (const tab of tabsToCheck) {
      await nav.getByRole('button', { name: tab.label }).click();
      await page.waitForTimeout(200);
      allViolations.push(...(await collectSeriousA11yViolations(page, tab.name)));
    }

    expect(
      allViolations,
      `WCAG 2.1 AA violations detected:\n${allViolations.join('\n')}`
    ).toEqual([]);
  });

  test('meets core browser load time and CLS Web Vitals budgets on overview', async ({ page }) => {
    await page.addInitScript(() => {
      let clsValue = 0;
      (window as unknown as { __clsScore?: number }).__clsScore = 0;
      try {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as Array<
            PerformanceEntry & { value?: number; hadRecentInput?: boolean }
          >) {
            if (!entry.hadRecentInput && typeof entry.value === 'number') {
              clsValue += entry.value;
              (window as unknown as { __clsScore?: number }).__clsScore = clsValue;
            }
          }
        });
        observer.observe({ type: 'layout-shift', buffered: true });
      } catch {
        // PerformanceObserver layout-shift non supporté
      }
    });

    await loginViaUi(page, E2E_PASSWORD);
    await page.waitForLoadState('load');
    await page.waitForTimeout(400);

    const metrics = await page.evaluate(() => {
      const navEntry = performance.getEntriesByType('navigation')[0] as
        | PerformanceNavigationTiming
        | undefined;
      const dclMs = navEntry ? navEntry.domContentLoadedEventEnd - navEntry.startTime : 0;
      const cls = (window as unknown as { __clsScore?: number }).__clsScore ?? 0;
      return { dclMs, cls };
    });

    expect(metrics.dclMs).toBeGreaterThanOrEqual(0);
    expect(metrics.dclMs).toBeLessThan(5_000);
    expect(metrics.cls).toBeLessThanOrEqual(0.1);
  });
});
