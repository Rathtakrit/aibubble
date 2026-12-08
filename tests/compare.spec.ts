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

for (const [width, height] of [[1440, 900], [1280, 720], [1024, 768], [390, 844], [360, 780]]) {
  test(`Compare fits at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    if (width >= 900) {
      const h1Size = await page.locator('#compare h1').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      expect(h1Size).toBeGreaterThanOrEqual(52);
    }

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

    await page.getByRole('button', { name: 'Total ($)', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Total ($)', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(growth.locator('[data-growth-svg]')).toContainText('$20.0T');

    await page.getByRole('button', { name: 'Around peak', exact: true }).click();
    await expect(growth.locator('[data-growth-svg]')).toContainText('Historical records only, not a forecast');
    await expect(growth.locator('[data-growth-svg]')).toContainText('Peak / Latest');

    const aiLastX = await growth.locator('[data-growth-svg] path').first().evaluate(node => {
      const d = node.getAttribute('d') ?? '';
      const nums = [...d.matchAll(/[ML]([\d.]+),/g)].map(m => Number(m[1]));
      return nums.at(-1) ?? 0;
    });
    const zeroLineX = await growth.locator('[data-growth-svg] line[stroke-dasharray="4 4"]').evaluate(node => Number(node.getAttribute('x1')));
    expect(Math.abs(aiLastX - zeroLineX)).toBeLessThanOrEqual(2);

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
  await expect(page.locator('[data-result]')).toHaveText('Pick at least one company for AI at Lowest');

  await playersDialog.locator('input[data-side="0"]').first().check();
  await expect(page.locator('[data-result]')).not.toHaveText('Pick at least one company for AI at Lowest');
  await playersDialog.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  const sourcesDialog = page.locator('[data-dialog="sources"]');
  await expect(sourcesDialog).toBeVisible();
  await expect(sourcesDialog.locator('[data-source-period-control]')).toBeVisible();
  await expect(sourcesDialog.locator('[data-source-panel="1"]')).toContainText('Dot-com burst');
});

test('Size mode bubble readout, exposure isolation, date picker, and Housing preset work', async ({ page, isMobile }) => {
  await open(page);

  await page.locator('[data-size] [data-exposure="1"] .company').first().click();
  const readout = page.locator('[data-bubble-readout]');
  await expect(readout).toBeVisible();
  await expect(readout.locator('[data-readout-meta]')).toContainText('of Dot-com');
  await expect(readout.locator('[data-readout-source]')).toHaveAttribute('href', /^https:\/\//);

  if (isMobile) {
    await readout.locator('[data-readout-close]').click();
  } else {
    await page.keyboard.press('Escape');
  }
  await expect(readout).toBeHidden();

  if (!isMobile) {
    await expect(page.locator('[data-side="0"] [data-concentration]')).toContainText('Top 3 hold');
    const focusA = page.locator('[data-focus-side="0"]');
    await focusA.click();
    await expect(focusA).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-size] [data-exposure="1"]')).toHaveAttribute('data-dimmed', '');
    await focusA.click();
    await expect(page.locator('[data-size] [data-exposure="1"]')).not.toHaveAttribute('data-dimmed', '');
  }

  await page.locator('[data-quick="housing"]').click();
  await expect(page.locator('[data-side="1"] [data-tile]')).toContainText('Housing');
  await expect(page.locator('[data-side="1"] [data-caption]')).toContainText('21 Feb 2007');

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

test('Inflation toggle adjusts Size, Growth, readout, Sources, and URL state', async ({ page, isMobile }) => {
  await open(page);
  const toggle = page.locator('[data-inflation]');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('[data-side="1"] [data-total]')).toHaveText('$4.4T');
  await expect(page.locator('[data-result]')).toHaveText('AI at Lowest is 14% smaller than Dot-com at Peak');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-side="1"] [data-total]')).toHaveText('$8.8T');
  await expect(page.locator('[data-result]')).toHaveText('AI at Lowest is 41% smaller than Dot-com at Peak');
  expect(page.url()).toContain('i=1');

  await page.locator('[data-size] [data-exposure="1"] .company').first().click();
  const readout = page.locator('[data-bubble-readout]');
  await expect(readout).toBeVisible();
  await expect(readout.locator('[data-readout-meta]')).toContainText('Oct 2026 $');
  if (isMobile) {
    await readout.locator('[data-readout-close]').click();
  } else {
    await page.keyboard.press('Escape');
  }

  await page.getByRole('button', { name: 'Growth', exact: true }).click();
  await expect(page.locator('[data-result]')).toContainText('Dot-com at Peak grew 79% a year on average.');

  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  const sources = page.locator('[data-dialog="sources"]');
  await expect(sources).toBeVisible();
  await expect(sources.locator('[data-currency-note]')).toContainText('Consumer Price Index');
  const cpiLink = sources.locator('[data-source-panel="0"] a[href="https://fred.stlouisfed.org/series/CPIAUCNS"]');
  await expect(cpiLink).toContainText('US CPI-U');
  await sources.getByRole('button', { name: 'Close' }).click();

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('[data-side="1"] [data-total]')).toHaveText('$4.4T');
  expect(page.url()).not.toContain('i=1');
});

for (const [width, height] of [[1440, 900], [1280, 720], [1024, 768], [390, 844], [360, 780]]) {
  test(`Inflation ON fits at ${width}x${height} in Size, Change %, and Growth`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/compare/?a=ai:lowest&b=dotcom:peak&m=size&i=1');
    await page.evaluate(() => document.fonts.ready.then(() => null));
    await expect(page.locator('[data-inflation]')).toHaveAttribute('aria-pressed', 'true');

    for (const measure of ['Size', 'Change %', 'Growth'] as const) {
      if (measure !== 'Size') {
        await page.getByRole('button', { name: measure, exact: true }).click();
      }
      const targetHeights = await page.locator('.site-header a:visible, main button:visible, .picker summary:visible')
        .evaluateAll(targets => targets.map(target => target.getBoundingClientRect().height));
      expect(Math.min(...targetHeights), `${measure} controls keep 44px height`).toBeGreaterThanOrEqual(44);

      const overflow = await page.evaluate(() => ({
        vertical: document.documentElement.scrollHeight - window.innerHeight,
        horizontal: document.documentElement.scrollWidth - window.innerWidth,
      }));
      expect(overflow, `${measure} overflow at ${width}x${height}`).toEqual({ vertical: 0, horizontal: 0 });
    }
  });
}

test('Inflation URL state boots cleanly and invalid i param falls back', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.goto('/compare/?a=ai:latest&b=dotcom:peak&m=size&i=1');
  await expect(page.locator('[data-inflation]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-side="1"] [data-total]')).toHaveText('$8.8T');

  await page.goto('/compare/?i=bogus');
  await expect(page.locator('[data-inflation]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('[data-side="1"] [data-total]')).toHaveText('$4.4T');
  expect(errors).toEqual([]);
});

test('Change % bars grow from the 0% axis without sliding across it', async ({ page, isMobile }) => {
  await open(page);

  for (const idx of ['0', '1']) {
    await expect(page.locator(`[data-bar="${idx}"]`)).toHaveAttribute('width', '0');
    await expect(page.locator(`[data-bar="${idx}"]`)).toHaveAttribute('x', '300');
  }

  await page.evaluate(() => {
    type Sample = { x0: number; w0: number; x1: number; w1: number };
    const win = window as unknown as { __barSamples?: Sample[]; __sampling?: boolean };
    win.__barSamples = [];
    win.__sampling = true;
    const sample = () => {
      const b0 = document.querySelector('[data-bar="0"]');
      const b1 = document.querySelector('[data-bar="1"]');
      if (b0 && b1) {
        win.__barSamples!.push({
          x0: Number(b0.getAttribute('x')),
          w0: Number(b0.getAttribute('width')),
          x1: Number(b1.getAttribute('x')),
          w1: Number(b1.getAttribute('width')),
        });
      }
      if (win.__sampling) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });

  await page.locator('[data-quick="housing"]').click();
  await page.getByRole('button', { name: 'Change %', exact: true }).click();
  await page.waitForTimeout(550);

  if (isMobile) await page.locator('[data-side="1"] .picker summary').click();
  await page.locator('[data-side="1"] [data-moment="lowest"]').click();
  await page.waitForTimeout(550);

  await page.locator('[data-swap]').click();
  await page.waitForTimeout(550);

  const samples = await page.evaluate(() => {
    const win = window as unknown as { __barSamples?: { x0: number; w0: number; x1: number; w1: number }[]; __sampling?: boolean };
    win.__sampling = false;
    return win.__barSamples ?? [];
  });
  expect(samples.length).toBeGreaterThan(0);
  for (const s of samples) {
    expect(Math.abs(s.x0 - 300) < 0.5 || Math.abs(s.x0 + s.w0 - 300) < 0.5, `Bar 0 detached: x=${s.x0}, w=${s.w0}`).toBe(true);
    expect(Math.abs(s.x1 - 300) < 0.5 || Math.abs(s.x1 + s.w1 - 300) < 0.5, `Bar 1 detached: x=${s.x1}, w=${s.w1}`).toBe(true);
  }

  const final0 = await page.locator('[data-bar="0"]').evaluate(el => ({ x: Number(el.getAttribute('x')), w: Number(el.getAttribute('width')) }));
  const final1 = await page.locator('[data-bar="1"]').evaluate(el => ({ x: Number(el.getAttribute('x')), w: Number(el.getAttribute('width')) }));
  expect(final0.w).toBeGreaterThan(5);
  expect(final0.x).toBeLessThan(300);
  expect(Math.abs(final0.x + final0.w - 300)).toBeLessThan(0.5);
  expect(final1.w).toBeGreaterThan(5);
  expect(Math.abs(final1.x - 300)).toBeLessThan(0.5);
});

test('Growth curves animate on entry and complete cleanly under normal and reduced motion', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);

  await page.getByRole('button', { name: 'Growth', exact: true }).click();
  await expect(page.locator('[data-growth-svg] path')).toHaveCount(2);

  await expect.poll(async () => page.locator('[data-growth-svg]').evaluate(svg => ({
    offsets: Array.from(svg.querySelectorAll('path')).map(p => p.getAttribute('stroke-dashoffset')),
    radii: Array.from(svg.querySelectorAll('circle')).map(c => c.getAttribute('r')),
    opacitiesSettled: Array.from(svg.querySelectorAll('text')).every(t => t.style.opacity === ''),
  }))).toEqual({
    offsets: [null, null],
    radii: ['5.5', '5.5'],
    opacitiesSettled: true,
  });

  await page.getByRole('button', { name: 'Around peak', exact: true }).click();
  await expect.poll(async () => page.locator('[data-growth-svg]').evaluate(svg => ({
    offsets: Array.from(svg.querySelectorAll('path')).map(p => p.getAttribute('stroke-dashoffset')),
    radii: Array.from(svg.querySelectorAll('circle')).map(c => c.getAttribute('r')),
  }))).toEqual({ offsets: [null, null], radii: ['5.5', '5.5'] });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await page.getByRole('button', { name: 'Growth', exact: true }).click();
  const immediate = await page.locator('[data-growth-svg]').evaluate(svg => ({
    offsets: Array.from(svg.querySelectorAll('path')).map(p => p.getAttribute('stroke-dashoffset')),
    radii: Array.from(svg.querySelectorAll('circle')).map(c => c.getAttribute('r')),
  }));
  expect(immediate).toEqual({ offsets: [null, null], radii: ['5.5', '5.5'] });
  expect(errors).toEqual([]);
});
