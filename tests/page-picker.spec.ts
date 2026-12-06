import { expect, test } from '@playwright/test';

for (const [path, label] of [['/', 'AI'], ['/past/dotcom/', 'Dot-com'], ['/compare/', 'Compare']]) {
  test(`phone page picker shows ${label} and returns focus on Escape`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Phone layout');
    await page.goto(path);
    const pill = page.locator('.page-pill');
    const panel = page.locator('#phone-pages');
    await expect(pill).toHaveAccessibleName(label);
    await expect(pill).toHaveAttribute('aria-controls', 'phone-pages');
    await expect(pill).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeHidden();
    await pill.focus();
    await page.keyboard.press('Enter');
    await expect(pill).toHaveAttribute('aria-expanded', 'true');
    await expect(panel.getByRole('link')).toHaveCount(4);
    await expect(panel.locator('.phone-page-label')).toHaveText(['AI', 'Dot-com', 'Housing', 'Compare']);
    await expect(panel.locator('.phone-page-sub')).toHaveText(['Today', 'The 1990s', 'The 2000s', 'All three side by side']);
    const current = panel.getByRole('link', { name: label, exact: true });
    await expect(current).toHaveAttribute('aria-current', 'page');
    await expect(current).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(pill).toHaveAttribute('aria-expanded', 'false');
    await expect(pill).toBeFocused();
  });
}

test('phone page picker dismisses over the sheet without moving it, and navigates to Dot-com', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout');
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready.then(() => null));
  const pill = page.locator('.page-pill');
  const panel = page.locator('#phone-pages');
  const sheet = page.locator('.layout-phone .sheet');
  const before = await sheet.boundingBox();
  expect(before).not.toBeNull();
  await pill.tap();
  await expect(panel).toBeVisible();
  expect(await sheet.boundingBox()).toEqual(before);
  await page.touchscreen.tap(195, 800);
  await expect(panel).toBeHidden();
  expect(await sheet.boundingBox()).toEqual(before);
  await pill.tap();
  await expect(panel).toBeVisible();
  await pill.tap();
  await expect(panel).toBeHidden();
  await pill.tap();
  const dotcom = panel.getByRole('link', { name: 'Dot-com', exact: true });
  await expect(dotcom).toHaveAttribute('href', '/past/dotcom/');
  await dotcom.tap();
  // The story adds its default chapter to the address after arrival.
  await expect(page).toHaveURL('/past/dotcom/?chapter=1');
});

test('404 header links fit without clipping at 360px and keep 44px touch targets', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 360, height: 780 } : { width: 1280, height: 800 });
  await page.goto('/404.html');
  await page.evaluate(() => document.fonts.ready.then(() => null));
  const metrics = await page.evaluate(() => ({
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
    links: [...document.querySelectorAll<HTMLElement>('.site-header a')]
      .filter(el => el.checkVisibility())
      .map(el => {
        const rect = el.getBoundingClientRect();
        return {
          text: el.textContent?.trim(),
          width: rect.width,
          height: rect.height,
          clipped: el.scrollWidth > el.clientWidth + 1,
        };
      }),
  }));
  expect(metrics.overflowX).toBeLessThanOrEqual(0);
  for (const link of metrics.links) {
    expect(link.clipped, `${link.text} should not clip`).toBe(false);
    expect(link.height, `${link.text} height`).toBeGreaterThanOrEqual(44);
    expect(link.width, `${link.text} width`).toBeGreaterThanOrEqual(44);
  }
});
