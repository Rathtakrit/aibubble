import { expect, test, type Page } from '@playwright/test';

const toggle = (page: Page) => page.locator('.theme-toggle:visible');
const paths = ['/', '/past/dotcom/', '/past/housing/', '/compare/', '/404.html'];

test.beforeEach(async ({ page }, { project }) => {
  await page.setViewportSize(project.name === 'phone'
    ? { width: 390, height: 844 }
    : { width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
});

test('every header follows the system until a theme is chosen', async ({ page }) => {
  const root = page.locator('html');
  for (const path of paths) {
    await page.goto(path);
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await expect(root).toHaveCSS('color-scheme', 'dark');
    const button = toggle(page);
    await expect(button).toBeVisible();
    await expect(button).toHaveText('Light');
    await expect(button).toHaveAccessibleName('Switch to light theme');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    const size = (await button.boundingBox())!;
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
    await expect(button.locator('xpath=preceding-sibling::*[1]')).toHaveClass('header-vote');
  }

  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(toggle(page)).toHaveText('Dark');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => {
    try { return localStorage.getItem('theme'); } catch { return undefined; }
  })).toBeNull();
});

test('choosing light overrides system changes and survives a reload', async ({ page }) => {
  await page.goto('/');
  const root = page.locator('html');
  const button = toggle(page);
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await button.click();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(root).toHaveCSS('color-scheme', 'light');
  await expect(button).toHaveText('Dark');
  await expect(button).toHaveAccessibleName('Switch to dark theme');
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(button).toHaveText('Dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveCSS('color-scheme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.goto('/compare/');
  await expect(root).toHaveAttribute('data-theme', 'light');
  await button.click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the dark palette still follows the system', async ({ page }) => {
    await page.goto('/compare/');
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(27, 26, 23)');
    await expect(toggle(page)).toHaveCount(0);
  });
});
