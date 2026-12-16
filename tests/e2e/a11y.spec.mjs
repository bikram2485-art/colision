import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('CollisionLab WCAG 2.2 Accessibility', () => {
  test('zero critical/serious axe-core violations and skip link works', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('#main');

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const seriousOrCritical = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(seriousOrCritical).toEqual([]);

    await page.keyboard.press('Tab');
    const skipFocused = await page.evaluate(() => document.activeElement?.className);
    expect(skipFocused).toContain('skip-link');
    await page.keyboard.press('Enter');
    const mainFocusedId = await page.evaluate(() => document.activeElement?.id);
    expect(mainFocusedId).toBe('main');
  });

  test('WAI-ARIA tabs support arrow keys, Home/End, and panel labelling', async ({ page }) => {
    await page.goto('/');
    const tabA = page.locator('#tabBodyA');
    const tabB = page.locator('#tabBodyB');
    const panel = page.locator('#bodyTabPanel');

    await tabA.focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabB).toBeFocused();
    await expect(tabB).toHaveAttribute('aria-selected', 'true');
    await expect(panel).toHaveAttribute('aria-labelledby', 'tabBodyB');

    await page.keyboard.press('Home');
    await expect(tabA).toBeFocused();
    await expect(tabA).toHaveAttribute('aria-selected', 'true');
  });

  test('shortcuts modal traps focus, hides background via inert, and restores focus on Escape', async ({ page }) => {
    await page.goto('/');
    const openBtn = page.locator('#openShortcutsBtn');
    const modal = page.locator('#shortcutsModal');
    const closeBtn = page.locator('#closeShortcutsBtn');

    await openBtn.click();
    await expect(modal).toHaveAttribute('aria-hidden', 'false');
    await expect(closeBtn).toBeFocused();

    // Verify background main is inert while dialog is open
    const mainInert = await page.evaluate(() => document.getElementById('main')?.hasAttribute('inert'));
    expect(mainInert).toBe(true);

    await page.keyboard.press('Shift+Tab');
    const activeInsideModal = await page.evaluate(() => Boolean(document.getElementById('shortcutsModal')?.contains(document.activeElement)));
    expect(activeInsideModal).toBe(true);

    await page.keyboard.press('Escape');
    await expect(modal).toHaveAttribute('aria-hidden', 'true');
    await expect(openBtn).toBeFocused();
  });

  test('keyboard aiming pad moves Impactor B vector without pointer drag', async ({ page }) => {
    await page.goto('/');
    const pad = page.locator('#kbAimPad');
    const readout = page.locator('#kbAimReadout');

    await pad.focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');

    await expect(readout).toContainText('Custom vector:');
    await expect(pad).toHaveAttribute('aria-valuenow', '165');
  });

  test('no horizontal overflow at 320px mobile width', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
