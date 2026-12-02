import { expect, test, type Locator, type Page } from '@playwright/test';

type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;

async function open(page: Page) {
  const response = await page.goto('/compare/');
  expect(response?.ok(), '/compare/ should load').toBe(true);
  await page.evaluate(() => document.fonts.ready.then(() => null));
}

async function box(locator: Locator, message: string): Promise<Box> {
  await expect(locator, message).toBeVisible();
  const rect = await locator.boundingBox();
  expect(rect, message).not.toBeNull();
  return rect!;
}

for (const [width, height] of [[1440, 900], [1280, 720], [390, 844], [360, 780]]) {
  test(`Compare fits at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);

    const drawing = await box(page.locator('.drawing'), 'Bubble drawing');
    // On phone the result text and actions occupy separate rows (display: contents).
    for (const selector of ['.result', '.actions', ...(width >= 900 ? ['.result-row'] : [])]) {
      const row = await box(page.locator(selector), selector);
      expect(row.y - (drawing.y + drawing.height), `${selector} should clear the drawing`).toBeGreaterThanOrEqual(8);
    }

    const bubble = await box(page.locator('[data-size] .outline').last(), 'Larger bubble outline');
    expect(bubble.width, 'Larger bubble diameter in CSS pixels').toBeGreaterThanOrEqual(260);
    expect(bubble.y + bubble.height, 'Bubble outline should stay inside the drawing').toBeLessThanOrEqual(drawing.y + drawing.height);

    const targetHeights = await page.locator('.site-header a:visible, main button:visible, .picker summary:visible')
      .evaluateAll(targets => targets.map(target => target.getBoundingClientRect().height));
    expect(Math.min(...targetHeights), 'Visible Compare controls should keep their 44px height').toBeGreaterThanOrEqual(44);

    const overflow = await page.evaluate(() => ({
      vertical: document.documentElement.scrollHeight - window.innerHeight,
      horizontal: document.documentElement.scrollWidth - window.innerWidth,
    }));
    expect(overflow).toEqual({ vertical: 0, horizontal: 0 });
  });
}
