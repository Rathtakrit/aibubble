import { expect, test, type Page } from '@playwright/test';

const timelineToggle = (page: Page) => page.locator('.timeline-controls [data-action="timeline-zoom"] + .theme-toggle');
const headerToggle = (page: Page) => page.locator('.site-header .header-vote + .theme-toggle:visible');
const explorePaths = ['/', '/past/dotcom/', '/past/housing/'];
const headerPaths = ['/compare/', '/404.html'];

test.beforeEach(async ({ page }, { project }) => {
  await page.setViewportSize(project.name === 'phone'
    ? { width: 390, height: 844 }
    : { width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
});

test('every theme toggle follows the system until a theme is chosen', async ({ page }) => {
  const root = page.locator('html');
  for (const path of [...explorePaths, ...headerPaths]) {
    await page.goto(path);
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await expect(root).toHaveCSS('color-scheme', 'dark');
    const button = explorePaths.includes(path) ? timelineToggle(page) : headerToggle(page);
    await expect(page.locator('.theme-toggle:visible')).toHaveCount(1);
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-label', 'Switch to light theme');
    await expect(button).toHaveAttribute('title', 'Switch to light theme');
    await expect(button.locator('.theme-toggle-sun')).toBeVisible();
    await expect(button.locator('.theme-toggle-moon')).toBeHidden();
    await expect(button).toHaveAccessibleName('Switch to light theme');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    const size = (await button.boundingBox())!;
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
  }

  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  const button = headerToggle(page);
  await expect(button).toHaveAttribute('aria-label', 'Switch to dark theme');
  await expect(button).toHaveAttribute('title', 'Switch to dark theme');
  await expect(button.locator('.theme-toggle-moon')).toBeVisible();
  await expect(button.locator('.theme-toggle-sun')).toBeHidden();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => {
    try { return localStorage.getItem('theme'); } catch { return undefined; }
  })).toBeNull();
});

test('choosing light overrides system changes and survives a reload', async ({ page }) => {
  await page.goto('/');
  const root = page.locator('html');
  const button = timelineToggle(page);
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await button.click();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(root).toHaveCSS('color-scheme', 'light');
  await expect(button).toHaveAttribute('aria-label', 'Switch to dark theme');
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(button).toHaveAttribute('aria-label', 'Switch to dark theme');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveCSS('color-scheme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.goto('/compare/');
  await expect(root).toHaveAttribute('data-theme', 'light');
  const compareButton = headerToggle(page);
  await expect(compareButton).toHaveAttribute('aria-label', 'Switch to dark theme');
  await compareButton.click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
});

test('phone timeline controls fit on one row with the arrows on the right', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Phone layout only');
  await page.emulateMedia({ colorScheme: 'light' });
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: width === 360 ? 780 : 844 });
    for (const path of explorePaths) {
      await page.goto(path);
      const button = timelineToggle(page);
      await expect(button).toBeVisible();
      await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      const row = page.locator('.timeline-controls:visible');
      const controls = await row.locator('button:visible').all();
      const bounds = (await row.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      for (const control of controls) {
        const box = (await control.boundingBox())!;
        expect(box.y).toBeCloseTo(bounds.y);
        expect(box.x).toBeGreaterThanOrEqual(bounds.x);
        expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
      }
      const later = (await row.locator('[data-timeline-next]').boundingBox())!;
      expect(later.x + later.width).toBeCloseTo(bounds.x + bounds.width);
    }
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the dark palette still follows the system', async ({ page }) => {
    await page.goto('/compare/');
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(36, 34, 30)');
    await expect(headerToggle(page)).toHaveCount(0);
  });
});
