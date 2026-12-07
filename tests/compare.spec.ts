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

for (const [width, height] of [[1440, 900], [1280, 720], [390, 844], [360, 780]]) {
  test(`Growth mode works and fits at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);

    await page.getByRole('button', { name: 'Growth', exact: true }).click();
    const growth = page.locator('[data-growth]');
    await expect(growth).toBeVisible();
    await expect(page.locator('[data-result]')).toContainText('a year on average');
    await expect(growth.locator('[data-growth-svg] path')).toHaveCount(2);
    await expect(growth.locator('[data-growth-svg]')).toContainText('Dot-com burst');

    const readout = page.locator('[data-growth-readout]');
    const resting = await readout.innerText();
    expect(resting).toContain('doubles ~');

    // Switch through all three Growth lenses without overflowing the viewport.
    await page.getByRole('button', { name: 'Total ($)', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Total ($)', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(growth.locator('[data-growth-svg]')).toContainText('$20.0T');

    await page.getByRole('button', { name: 'Around peak', exact: true }).click();
    await expect(growth.locator('[data-growth-svg]')).toContainText('Historical records only, not a forecast');
    await expect(growth.locator('[data-growth-svg]')).toContainText('Peak / Latest');

    // AI stops at x = 0 (Peak / Latest) with zero extrapolation into positive years.
    const aiLastX = await growth.locator('[data-growth-svg] path').first().evaluate(node => {
      const d = node.getAttribute('d') ?? '';
      const nums = [...d.matchAll(/[ML]([\d.]+),/g)].map(m => Number(m[1]));
      return nums.at(-1) ?? 0;
    });
    const zeroLineX = await growth.locator('[data-growth-svg] line[stroke-dasharray="4 4"]').evaluate(node => Number(node.getAttribute('x1')));
    expect(Math.abs(aiLastX - zeroLineX)).toBeLessThanOrEqual(2);

    // Scrubbing updates the readout to a specific dated snapshot.
    const svgBox = await box(growth.locator('[data-growth-svg]'), 'Growth chart');
    await page.mouse.move(svgBox.x + svgBox.width * 0.45, svgBox.y + svgBox.height * 0.5);
    await expect(readout).not.toHaveText(resting);
    await expect(readout).toContainText('$');

    const targetHeights = await page.locator('.site-header a:visible, main button:visible, .picker summary:visible')
      .evaluateAll(targets => targets.map(target => target.getBoundingClientRect().height));
    expect(Math.min(...targetHeights), 'Visible Growth controls keep 44px height').toBeGreaterThanOrEqual(44);

    const overflow = await page.evaluate(() => ({
      vertical: document.documentElement.scrollHeight - window.innerHeight,
      horizontal: document.documentElement.scrollWidth - window.innerWidth,
    }));
    expect(overflow).toEqual({ vertical: 0, horizontal: 0 });
  });
}

test('Growth mode respects Players filtering and Sources burst links', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Growth', exact: true }).click();

  await page.getByRole('button', { name: /^Players/ }).click();
  const playersDialog = page.locator('[data-dialog="players"]');
  await expect(playersDialog).toBeVisible();
  await playersDialog.locator('[data-player-toggle="0"]').click();
  await expect(page.locator('[data-result]')).toHaveText('Pick at least one company for A');

  await playersDialog.locator('input[data-side="0"]').first().check();
  await expect(page.locator('[data-result]')).not.toHaveText('Pick at least one company for A');
  await playersDialog.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  const sourcesDialog = page.locator('[data-dialog="sources"]');
  await expect(sourcesDialog).toBeVisible();
  await expect(sourcesDialog.locator('[data-source-period-control]')).toBeVisible();
  await expect(sourcesDialog.locator('[data-source-panel="1"]')).toContainText('Dot-com burst');
});

test('Size mode bubble readout, exposure isolation, date picker, and Housing preset work', async ({ page, isMobile }) => {
  await open(page);

  // Clicking a company circle opens the sourced readout card.
  await page.locator('[data-size] [data-exposure="1"] .company').first().click();
  const readout = page.locator('[data-bubble-readout]');
  await expect(readout).toBeVisible();
  await expect(readout.locator('[data-readout-meta]')).toContainText('of B');
  await expect(readout.locator('[data-readout-source]')).toHaveAttribute('href', /^https:\/\//);

  if (isMobile) {
    await readout.locator('[data-readout-close]').click();
  } else {
    await page.keyboard.press('Escape');
  }
  await expect(readout).toBeHidden();

  if (!isMobile) {
    // Desktop legend toggles exposure isolation and shows top-3 concentration context.
    await expect(page.locator('[data-side="0"] [data-concentration]')).toContainText('Top 3 hold');
    const focusA = page.locator('[data-focus-side="0"]');
    await focusA.click();
    await expect(focusA).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-size] [data-exposure="1"]')).toHaveAttribute('data-dimmed', '');
    await focusA.click();
    await expect(page.locator('[data-size] [data-exposure="1"]')).not.toHaveAttribute('data-dimmed', '');
  }

  // Housing quick preset sets Side B to Housing peak.
  await page.locator('[data-quick="housing"]').click();
  await expect(page.locator('[data-side="1"] [data-tile]')).toContainText('Housing');
  await expect(page.locator('[data-side="1"] [data-caption]')).toContainText('21 Feb 2007');

  // Pick a specific recorded date from the date select.
  if (isMobile) {
    await page.locator('[data-side="0"] .picker summary').click();
  }
  await page.locator('[data-side="0"] [data-date-select]').selectOption('2022-12-31');
  await expect(page.locator('[data-side="0"] [data-caption]')).toContainText('31 Dec 2022');
  expect(page.url()).toContain('a=ai:2022-12-31');
});

test('Shareable URL state boots directly and malformed queries fall back safely', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto('/compare/?a=ai:2022-12-31&b=housing:peak&m=growth&g=peak');
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.getByRole('button', { name: 'Growth', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Around peak', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-side="0"] [data-caption]')).toContainText('31 Dec 2022');
  await expect(page.locator('[data-side="1"] [data-caption]')).toContainText('21 Feb 2007');

  await page.goto('/compare/?a=bad:date&b=unknown:moment&m=bogus&g=wrong&pa=../../etc');
  await expect(page.getByRole('button', { name: 'Size', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-side="0"] [data-caption]')).toContainText('31 Dec 2018');
  await expect(page.locator('[data-side="1"] [data-caption]')).toContainText('31 Oct 2000');
  expect(errors).toEqual([]);
});

test('Compare Growth respects reduced motion without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await page.getByRole('button', { name: 'Growth', exact: true }).click();
  await page.getByRole('button', { name: 'Total ($)', exact: true }).click();
  await page.getByRole('button', { name: 'Around peak', exact: true }).click();
  await page.getByRole('button', { name: 'AI then vs AI now', exact: true }).click();
  await expect(page.locator('[data-growth]')).toBeVisible();
  expect(errors).toEqual([]);
});
