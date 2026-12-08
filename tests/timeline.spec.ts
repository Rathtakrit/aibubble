import { expect, test, type Locator, type Page } from '@playwright/test';
import aiNews from '../data/news.json' with { type: 'json' };
import dotcomNews from '../data/past/dotcom/news.json' with { type: 'json' };
import dotcomMeta from '../data/past/dotcom/meta.json' with { type: 'json' };
import housingNews from '../data/past/housing/news.json' with { type: 'json' };
import housingMeta from '../data/past/housing/meta.json' with { type: 'json' };
import { FIRST_CHAPTER_DAY } from '../src/lib/story.ts';

type Item = { id: string; date: string; title: string; kind: string; label?: string };
type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;

const timeline = (page: Page) => page.getByRole('region', { name: 'Timeline', exact: true });
const sheet = (page: Page) => page.getByRole('region', { name: 'News item', exact: true });
const daySlider = (page: Page) => page.getByRole('slider', { name: 'Day', exact: true });
const zoom = (page: Page) => timeline(page).getByRole('button', {
  name: /^(?:Whole timeline|Zoom(?: (?:the )?timeline)? (?:in|out)|Zoom (?:in|out)(?: (?:the )?timeline)?|Zoom timeline)$/i,
});
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const shortFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', timeZone: 'UTC',
});
const dateText = (date: string) => dateFormat.format(new Date(date));
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const center = (box: Box) => box.x + box.width / 2;

async function dotX(button: Locator) {
  return button.evaluate(el => {
    // A crowded dot's tap box can be asymmetric around its painted mark.
    const mark = Array.from(el.querySelectorAll('*')).find(child => {
      const r = child.getBoundingClientRect();
      const style = getComputedStyle(child);
      return r.width > 0 && r.width <= 24 && Math.abs(r.width - r.height) < 1 &&
        (style.position === 'absolute' || parseFloat(style.borderRadius) > 0) && child.checkVisibility();
    });
    const r = (mark ?? el).getBoundingClientRect();
    return r.x + r.width / 2;
  });
}

function ordered(items: Item[], start: string) {
  return items.filter(item => item.kind === 'money' && item.date >= start)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

const ai = ordered(aiNews.items, FIRST_CHAPTER_DAY);
const dotcom = ordered(dotcomNews.items, dotcomMeta.first_day);
const housing = ordered(housingNews.items, housingMeta.first_day);
const middle = ai[Math.floor(ai.length / 2)];
// Each bubble's plain address opens its story, so Explore is reached through an explicit day: the
// middle of the AI timeline, and a past set's first item, which its Explore opened on before.
const exploreDate: Record<string, string> = {
  '/': middle.date,
  '/past/dotcom': dotcom[0].date,
  '/past/housing': housing[0].date,
};

function dot(region: Locator, item: Item) {
  return region.getByRole('button', {
    name: new RegExp(`(?=.*${escape(dateText(item.date))})(?=.*${escape(item.title)})`),
  });
}

const cardRow = (page: Page) => timeline(page).locator('.phone-timeline-cards');
const eventCards = (page: Page) => cardRow(page).getByRole('button');
const currentCard = (page: Page) => cardRow(page).locator('[aria-current="true"]');
const progress = (page: Page) => timeline(page).getByRole('progressbar', { name: 'Position in the whole timeline' });

function step(page: Page, direction: 'Earlier' | 'Later', phone: boolean) {
  if (phone) return timeline(page).getByRole('button', { name: direction, exact: true });
  const name = direction === 'Earlier' ? '\u2190 Earlier' : 'Later \u2192';
  return page.getByRole('button', { name, exact: true });
}

async function open(page: Page, path = '/', item?: Item) {
  const address = item ? `${path}?news=${encodeURIComponent(item.id)}`
    : exploreDate[path] ? `${path.replace(/\/?$/, '/')}?date=${exploreDate[path]}` : path;
  const response = await page.goto(address);
  expect(response?.ok(), `${path} should load`).toBe(true);
}

async function shown(page: Page, item: Item) {
  const card = page.getByRole('main').or(sheet(page));
  const text = card.getByRole('heading', { name: item.title, exact: true });
  await expect(text.first(), `Selected news title: ${item.title}`).toBeVisible();
  const date = card.getByText(dateText(item.date), { exact: false }).filter({ visible: true });
  const sliderDate = daySlider(page).and(page.locator(`[aria-valuetext="${dateText(item.date)}"]`));
  if (await currentCard(page).isVisible()) {
    await expect(currentCard(page)).toHaveAttribute('data-news', item.id);
    await expect(progress(page)).toHaveAttribute('aria-valuetext', dateText(item.date));
  } else {
    await expect(date.or(sliderDate).first(), `Selected date: ${dateText(item.date)}`).toBeVisible();
  }
}

async function box(locator: Locator, message: string): Promise<Box> {
  await expect(locator, message).toBeVisible();
  const rect = await locator.boundingBox();
  expect(rect, message).not.toBeNull();
  return rect!;
}

function inside(inner: Box, outer: Box) {
  return inner.x >= outer.x && inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

async function zoomState(page: Page) {
  await expect(timeline(page), 'A visible region named Timeline is required').toBeVisible();
  await expect(zoom(page), 'Timeline should have an accessible zoom control').toBeVisible();
  const pressed = await zoom(page).getAttribute('aria-pressed');
  if (pressed !== null) return pressed === 'true';
  const label = await zoom(page).evaluate(el => el.getAttribute('aria-label') ?? el.textContent ?? '');
  expect(label, 'Zoom control should expose its state by name or aria-pressed').toMatch(/whole|\bin\b|\bout\b/i);
  return /whole|\bout\b/i.test(label);
}

async function setZoom(page: Page, inward: boolean) {
  if (await zoomState(page) !== inward) await zoom(page).click();
  await expect.poll(() => zoomState(page), { message: `Zoom should be ${inward ? 'in' : 'out'}` }).toBe(inward);
}

async function selectedDate(slider: Locator) {
  const label = await slider.getAttribute('aria-valuetext');
  const date = Date.parse(label ?? '');
  expect(Number.isFinite(date), `Day slider should expose a calendar date (got ${label})`).toBe(true);
  return date;
}

async function frame(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function bubbleDrawing(page: Page) {
  return page.locator('svg:has(circle)').filter({ visible: true }).evaluateAll(graphs => graphs.flatMap(graph =>
    Array.from(graph.querySelectorAll('circle'), circle => [circle.getAttribute('r'), circle.textContent].join(':')),
  ).sort().join('|'));
}

function dateLabelTexts(item: Item) {
  return [dateText(item.date), shortFormat.format(new Date(item.date)), item.date, item.label ?? item.title];
}

async function labelBoxes(region: Locator, items: Item[], other: RegExp = /(?!) /) {
  const texts = Array.from(new Set(items.flatMap(dateLabelTexts)));
  const pattern = new RegExp(`^(?:${texts.map(escape).join('|')})$|${other.source}`);
  return region.getByText(pattern).filter({ visible: true }).evaluateAll(elements => elements.flatMap(element => {
    const style = getComputedStyle(element);
    if (style.opacity === '0' || style.visibility !== 'visible') return [];
    const range = document.createRange();
    range.selectNodeContents(element);
    const rect = range.getBoundingClientRect();
    if (!rect.width || !rect.height || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
    return [{ text: element.textContent!.trim(), x: rect.x, y: rect.y, width: rect.width, height: rect.height }];
  }));
}

async function pointerClick(page: Page, x: number, y: number, phone: boolean) {
  if (phone) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

// Use the drawn date marker when provided; otherwise infer the thumb from the range value.
function readHandleX(node: Element, timing?: { button: Element; delay: number }) {
  const measure = () => {
    const input = node as HTMLInputElement;
    const rect = input.getBoundingClientRect();
    const siblings = [...(input.parentElement?.children ?? [])];
    const marker = siblings.find(el =>
      el.hasAttribute('data-timeline-current') && el.checkVisibility());
    if (marker) {
      const mark = marker.getBoundingClientRect();
      return mark.x + mark.width / 2;
    }
    // A range can extend past the rail to give its thumb room at either end.
    const rail = input.parentElement?.getBoundingClientRect() ?? rect;
    const left = Math.max(rect.left, rail.left);
    const right = Math.min(rect.right, rail.right);
    return left + (right - left) * ((input.valueAsNumber - Number(input.min || 0)) /
      (Number(input.max || 100) - Number(input.min || 0)));
  };
  if (timing) {
    const sample = new Promise<number>(resolve => timing.button.addEventListener('click', () => {
      setTimeout(() => resolve(measure()), timing.delay);
    }, { once: true }));
    Object.assign(window, { timelineMotionSample: sample });
  }
  return measure();
}

const handleX = (slider: Locator) => slider.evaluate<number, undefined>(readHandleX, undefined);

function recordErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(`${page.url()}: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`${message.location().url || page.url()}: ${message.text()}`);
  });
  return errors;
}

for (const { path, items } of [{ path: '/', items: ai }, { path: '/past/dotcom', items: dotcom }]) {
  test(`Drag: ${path}`, async ({ page, context, isMobile }) => {
    test.skip(isMobile, 'Calendar rail is desktop only');
    await open(page, path, items[0]);
    const slider = daySlider(page);
    // Phone versions can have a Day slider in the sheet but no phone zoom control.
    if (await zoom(page).isVisible()) await setZoom(page, false);
    await expect(slider, 'The Day slider should be available for scrubbing').toBeVisible();
    await slider.scrollIntoViewIfNeeded();
    await slider.press('Home');
    await frame(page);
    const rail = await box(slider, 'Day slider');
    const x0 = Math.max(rail.x + 1, await handleX(slider));
    const y = rail.y + rail.height / 2;
    const touch = isMobile ? await context.newCDPSession(page) : null;
    const titles = new Set<string>();
    const drawings = new Set<string>();
    const dates: number[] = [];
    const titlePattern = new RegExp(`^(?:${items.map(item => escape(item.title)).join('|')})$`);
    const news = page.getByRole('main').or(sheet(page)).getByText(titlePattern).filter({ visible: true });
    const sample = async () => {
      await frame(page);
      dates.push(await selectedDate(slider));
      (await news.allTextContents()).forEach(title => titles.add(title.trim()));
      const drawing = await bubbleDrawing(page);
      if (drawing) drawings.add(drawing);
    };
    await sample();
    if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
    else {
      await page.mouse.move(x0, y);
      await page.mouse.down();
    }
    try {
      for (let i = 1; i <= 20; i++) {
        const x = x0 + (rail.x + rail.width - 1 - x0) * i / 20;
        if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
        else await page.mouse.move(x, y);
        await sample();
      }
    } finally {
      if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await page.mouse.up();
    }
    for (let i = 1; i < dates.length; i++) {
      expect.soft(dates[i], `Day at drag step ${i}: ${new Date(dates[i - 1]).toISOString()} -> ${new Date(dates[i]).toISOString()}`).toBeGreaterThanOrEqual(dates[i - 1]);
    }
    expect.soft(dates.at(-1), 'Drag should advance the date').toBeGreaterThan(dates[0]);
    expect.soft(titles.size, 'Different news titles should appear during the drag').toBeGreaterThan(1);
    expect(drawings.size, 'Bubble sizes or composition should change during the drag').toBeGreaterThan(1);
  });
}

test('Before first / after last', async ({ page, isMobile }) => {
  await open(page, '/', middle);
  await setZoom(page, false);
  const region = timeline(page);
  if (isMobile) {
    await eventCards(page).first().tap();
    await shown(page, ai[0]);
    await expect(step(page, 'Earlier', true)).toBeDisabled();
    await eventCards(page).last().tap();
    await shown(page, ai.at(-1)!);
    await expect(step(page, 'Later', true)).toBeDisabled();
    return;
  }
  const rail = await box(region.getByRole('slider', { name: 'Day', exact: true }), 'Timeline line (Day slider)');
  const first = await box(dot(region, ai[0]), 'First dot in whole timeline');
  const last = await box(dot(region, ai.at(-1)!), 'Last dot in whole timeline');
  const left = rail.x + 1;
  const right = rail.x + rail.width - 1;
  expect.soft(left, 'The line should extend to the left of the first dot').toBeLessThan(center(first));
  expect.soft(right, 'The line should extend to the right of the last dot').toBeGreaterThan(center(last));
  await pointerClick(page, left, rail.y + rail.height / 2, isMobile);
  await shown(page, ai[0]);
  // The selected title can change the height of the content above the rail.
  const afterFirst = await box(region.getByRole('slider', { name: 'Day', exact: true }), 'Timeline line after selecting the first item');
  await pointerClick(page, afterFirst.x + afterFirst.width - 1, afterFirst.y + afterFirst.height / 2, isMobile);
  await shown(page, ai.at(-1)!);
});

test('Click a dot', async ({ page, isMobile }) => {
  for (const item of [ai[0], middle, ai.at(-1)!]) {
    await test.step(item.title, async () => {
      // Start by the target in the zoom window, but not with it already selected.
      const index = ai.indexOf(item);
      await open(page, '/', ai[index === 0 ? 1 : index - 1]);
      const hasTimeline = await timeline(page).isVisible();
      if (hasTimeline) await setZoom(page, true);
      else await expect(daySlider(page), 'The phone sheet should expose the Day slider').toBeVisible();
      if (isMobile) {
        await dot(timeline(page), item).tap();
        await shown(page, item);
        await expect(currentCard(page)).toBeInViewport({ ratio: 1 });
        return;
      }
      const control = dot(hasTimeline ? timeline(page) : sheet(page), item);
      await expect(control, `Dot for ${item.title}`).toBeVisible();
      await control.click();
      await shown(page, item);
      await expect.configure({ soft: true }).poll(async () => Math.abs(await handleX(daySlider(page)) - await dotX(control)), {
        message: `Distance from the slider handle to ${item.title}'s dot`,
      }).toBeLessThanOrEqual(6);
    });
  }
});

test('Zoom', async ({ page, isMobile }) => {
  await open(page, '/', middle);
  const region = timeline(page);
  await setZoom(page, true);
  if (isMobile) {
    const index = ai.indexOf(middle);
    await expect(eventCards(page)).toHaveCount(7);
    await expect(eventCards(page).locator('time')).toHaveText(ai.slice(index - 3, index + 4).map(item => dateText(item.date)));
    const value = await progress(page).getAttribute('value');
    await setZoom(page, false);
    await expect(eventCards(page)).toHaveCount(ai.length);
    await expect(progress(page)).toHaveAttribute('value', value!);
    await expect(currentCard(page)).toBeInViewport({ ratio: 1 });
    return;
  }
  const dateMark = dot;
  const visibleIn = await box(region, 'Zoomed-in timeline');
  expect(inside(await box(dateMark(region, middle), 'Selected dot when zoomed in'), visibleIn)).toBe(true);
  const index = ai.indexOf(middle);
  const neighbours = [ai[index - 1], ai[index + 1]];
  await expect.poll(async () => (await labelBoxes(region, neighbours)).some(label => inside(label, visibleIn)), {
    message: 'At least one adjacent item should have a readable label within the zoomed-in timeline',
  }).toBe(true);
  await setZoom(page, false);
  const visibleOut = await box(region, 'Zoomed-out timeline');
  for (const item of [ai[0], ai.at(-1)!]) {
    expect(inside(await box(dateMark(region, item), `Whole-timeline dot for ${item.title}`), visibleOut), item.title).toBe(true);
  }
});

test('Earlier / Later', async ({ page, isMobile }) => {
  await open(page, '/', middle);
  await shown(page, middle);
  for (const inward of [true, false]) {
    await test.step(inward ? 'Zoomed in' : 'Zoomed out', async () => {
      const hasZoom = await zoom(page).isVisible();
      if (hasZoom) await setZoom(page, inward);
      else if (!inward) await setZoom(page, inward);
      await step(page, 'Earlier', isMobile).click();
      await shown(page, ai[ai.indexOf(middle) - 1]);
      if (hasZoom) expect(await zoomState(page), 'Earlier preserves zoom').toBe(inward);
      await step(page, 'Later', isMobile).click();
      await shown(page, middle);
      if (hasZoom) expect(await zoomState(page), 'Later preserves zoom').toBe(inward);
    });
  }
});

async function timelineStepFrames(button: Locator, sample: 'rings' | 'marker') {
  const page = button.page();
  const marker = page.locator('[data-timeline-current]:visible');
  await expect(marker).toBeVisible();
  await button.scrollIntoViewIfNeeded();
  // Start sampling at the click, not when Playwright's click command returns.
  const markerHandle = await marker.elementHandle();
  await button.evaluate((button, { marker, sample }) => {
    const rail = marker.closest('[data-timeline]')!;
    const red = 'rgb(180, 35, 24)';
    const measure = sample === 'rings' ? () => {
      const outline = getComputedStyle(marker, '::after');
      const markerRing = marker.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        outline.content !== 'none' && outline.content !== 'normal' && outline.visibility === 'visible' &&
        Number(outline.opacity) > 0 && outline.borderTopColor === red && parseFloat(outline.borderTopWidth) > 0;
      const dotRings = [...rail.querySelectorAll('.dot')].filter(dot =>
        dot.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        getComputedStyle(dot).boxShadow.includes(red));
      return Number(markerRing) + dotRings.length;
    } : () => marker.getBoundingClientRect().x;
    const frames = new Promise<number[]>(resolve => button.addEventListener('click', () => {
      const samples = [measure()];
      const start = performance.now();
      function record(now: number) {
        samples.push(measure());
        if (now - start < 1200) requestAnimationFrame(record);
        else resolve(samples);
      }
      requestAnimationFrame(record);
    }, { capture: true, once: true }));
    Object.assign(window, { timelineStepFrames: frames });
  }, { marker: markerHandle, sample });
  await button.click();
  return page.evaluate(() => (window as typeof window & { timelineStepFrames: Promise<number[]> }).timelineStepFrames);
}

async function chapterStepFrames(page: Page, phone: boolean, chapter: number, sample: 'rings' | 'marker') {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page, `/?chapter=${chapter}`);
  const next = phone ? page.locator('[data-timeline-next]') : page.getByRole('button', { name: /^Next chapter/ });
  const frames = await timelineStepFrames(next, sample);
  await expect(page).toHaveURL(new RegExp(`[?]chapter=${chapter + 1}$`));
  return frames;
}

function expectOneRing(rings: number[]) {
  expect(rings.length, 'Sample more than just the stationary endpoints').toBeGreaterThan(2);
  expect(Math.max(...rings.slice(1, -1)), 'Most red rings in any frame during the step').toBe(1);
  expect(Math.min(...rings), 'Fewest red rings in any frame').toBe(1);
  expect(Math.max(...rings), 'Most red rings including the endpoints').toBe(1);
}

test('One red ring on a chapter step', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The ring is desktop only');
  expectOneRing(await chapterStepFrames(page, isMobile, 10, 'rings'));
});

test('One red ring while stepping between news items', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The ring is desktop only');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page, '/', middle);
  for (const [direction, item] of [['Later', ai[ai.indexOf(middle) + 1]], ['Earlier', middle]] as const) {
    const rings = await timelineStepFrames(step(page, direction, isMobile), 'rings');
    await shown(page, item);
    expectOneRing(rings);
  }
});

test('Marker moves one way on a chapter step', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The marker is desktop only');
  const positions = await chapterStepFrames(page, isMobile, 7, 'marker');
  const direction = Math.sign(positions.at(-1)! - positions[0]) || 1;
  let furthest = positions[0] * direction;
  let backtrack = 0;
  for (const x of positions) {
    furthest = Math.max(furthest, x * direction);
    backtrack = Math.max(backtrack, furthest - x * direction);
  }
  expect(backtrack, 'Largest backward move from any earlier frame, in px').toBeLessThanOrEqual(1);
});

test('The AI footer minimap starts on the first day and supports keyboard scrubbing', async ({ page, isMobile }) => {
  await open(page, '/', middle);
  const strip = page.locator('.timeline-footer [data-timeline-strip]');
  if (isMobile) {
    await expect(strip).toBeHidden();
    return;
  }
  const ends = strip.locator('.timeline-strip-ends span');
  await expect(ends).toHaveCount(2);
  const month = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  await expect(ends.first()).toHaveText(month.format(new Date(FIRST_CHAPTER_DAY)));
  const scrub = strip.getByRole('slider', { name: 'Position in the whole timeline' });
  await scrub.press('Home');
  await expect(daySlider(page)).toHaveAttribute('aria-valuetext', dateText(ai[0].date));
  await scrub.press('End');
  await expect(daySlider(page)).toHaveAttribute('aria-valuetext', dateText(ai.at(-1)!.date));
});

test('Line keeps its width', async ({ page, isMobile }) => {
  await open(page, '/past/housing');
  const strip = page.locator('[data-strip-slider]');
  if (!isMobile) await strip.scrollIntoViewIfNeeded();
  for (const fraction of [0.2, 0.6, 0.35, 0.8, 0.5]) {
    if (isMobile) {
      await step(page, 'Later', true).tap();
    } else {
      const rail = await box(strip, 'Whole story strip');
      await page.mouse.click(rail.x + rail.width * fraction, rail.y + rail.height / 2);
    }
    await page.waitForTimeout(1_000);
  }
  if (isMobile) {
    expect((await box(cardRow(page), 'Card row')).width).toBe((await box(timeline(page), 'Timeline')).width);
    return;
  }
  const { lineWidth, rowWidth } = await page.locator('.timeline-row > [data-timeline]').evaluate(line => {
    const row = line.parentElement!;
    const { paddingLeft, paddingRight } = getComputedStyle(row);
    return {
      lineWidth: line.clientWidth,
      rowWidth: row.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight),
    };
  });
  expect(Math.abs(lineWidth - rowWidth), `Line width ${lineWidth}px should fill the row's ${rowWidth}px content width`)
    .toBeLessThanOrEqual(1);
});

test('Labels', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Floating rail labels are desktop only');
  await open(page, '/', middle);
  const region = timeline(page);
  await page.evaluate(() => document.fonts.ready.then(() => null));
  for (const inward of [true, false]) {
    await setZoom(page, inward);
    let labels: Awaited<ReturnType<typeof labelBoxes>> = [];
    await expect.poll(async () => {
      const visible = await box(region, 'Visible Timeline box');
      labels = (await labelBoxes(region, ai, /^(?:\d{4}|\d{1,2} [A-Za-z]{3,4}(?: \d{4})?|[A-Za-z]{3,4} \d{4})$/))
        .filter(label => inside(label, visible));
      return labels.length;
    }, { message: 'At least two date labels to compare' }).toBeGreaterThanOrEqual(2);
    for (const [index, a] of labels.entries()) {
      for (const b of labels.slice(index + 1)) {
        const overlaps = a.x < b.x + b.width && b.x < a.x + a.width &&
          a.y < b.y + b.height && b.y < a.y + a.height;
        expect.soft(overlaps, `${inward ? 'Zoomed in' : 'Zoomed out'}: "${a.text}" overlaps "${b.text}"`).toBe(false);
      }
    }
  }
});

test('Historical Explore fits the desktop viewport without page scroll', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Desktop layout only');
  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    for (const [name, path] of [
      ['Dot-com', '/past/dotcom/?date=2000-03-10'],
      ['Housing', '/past/housing/?date=2008-09-16'],
    ]) {
      await test.step(`${name} at ${width}x${height}`, async () => {
        await open(page, path);
        await expect(page.locator('body')).toHaveAttribute('data-mode', 'explore');
        await page.evaluate(() => document.fonts.ready.then(() => null));
        await frame(page);
        const overflow = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
        expect.soft(overflow, `${name} Explore at ${width}x${height} should not scroll`).toBe(0);
      });
    }
  }
});

test('Explore news labels clear the burst day marker', async ({ page, isMobile }) => {
  const aiAnchor = ai.find(item => item.date === '2023-10-17')!;
  test.skip(isMobile, 'The burst marker is desktop only');
  const sizes = [[1440, 900]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const [name, path] of [
      ['Housing', '/past/housing/?date=2008-09-16'],
      ['AI', `/?date=${aiAnchor.date}`],
    ]) {
      await test.step(`${name} at ${width}x${height}`, async () => {
        await open(page, path);
        await page.evaluate(() => document.fonts.ready.then(() => null));
        await frame(page);

        const rail = timeline(page).locator('[data-timeline]');
        const burst = rail.locator('.timeline-burst:visible');
        const hasBurst = await burst.isVisible();
        if (name === 'Housing') expect(hasBurst, 'The dotted burst line stays visible').toBe(true);
        // If there is no burst day, check against the solid current-day marker instead.
        const mark = await box(hasBurst ? burst : rail.locator('[data-timeline-current]'), 'Visible marker');
        const railBox = await box(rail, 'Timeline rail');
        if (hasBurst) {
          await expect(burst).toHaveCSS('border-left-style', 'dotted');
          expect(mark.width).toBeGreaterThan(0);
          expect(mark.height).toBe(railBox.height);
        }
        const labels = await rail.locator('.timeline-label[data-timeline-id]:visible').evaluateAll(elements =>
          elements.filter(el => el.checkVisibility({ visibilityProperty: true })).map(el => {
            const { left, top, right, bottom } = el.getBoundingClientRect();
            return { text: el.textContent?.trim(), left, top, right, bottom };
          }));
        const near = railBox.width / 4;
        expect(labels.some(label => label.left < mark.x + near && label.right > mark.x - near),
          'At least one visible news label is near the marker').toBe(true);
        if (name === 'Housing') {
          const axis = await box(rail.locator('.timeline-axis'), 'Timeline axis');
          expect(labels.some(label => label.top >= axis.y + axis.height),
            'At least one news label remains visible below the axis').toBe(true);
        }
        for (const label of labels) {
          const intersects = label.left < mark.x + mark.width && label.right > mark.x &&
            label.top < mark.y + mark.height && label.bottom > mark.y;
          expect.soft(intersects, `Marker intersects "${label.text}"`).toBe(false);
        }
      });
    }
  }
});

async function laterMotion(page: Page, phone: boolean, ms: number) {
  // At the end the zoom window cannot advance, so Later must change the handle's position.
  const last = ai.at(-1)!;
  await open(page, '/', ai.at(-2)!);
  await shown(page, ai.at(-2)!);
  const slider = daySlider(page);
  const later = step(page, 'Later', phone);
  await expect(slider, 'Visible Day slider for motion sampling').toBeVisible();
  await later.scrollIntoViewIfNeeded();
  // Sample in the browser at the requested time, not after the click command returns.
  const button = await later.elementHandle();
  const start = await slider.evaluate<number, { button: typeof button; delay: number }>(readHandleX, { button, delay: ms });
  if (phone) await later.tap();
  else await later.click();
  const during = await page.evaluate(() => (window as typeof window & { timelineMotionSample?: Promise<number> }).timelineMotionSample!);
  await shown(page, last);
  await expect(later).toBeDisabled();
  await slider.evaluate(async input => {
    await Promise.allSettled((input.parentElement ?? input).getAnimations({ subtree: true }).map(a => a.finished));
  });
  const end = await handleX(slider);
  expect(Math.abs(end - start), 'Later should move the handle from its starting position').toBeGreaterThan(1);
  return { start, during, end };
}

test('phone Explore money-flow legend: AI fits one line and past sets at most two', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout');
  const legend = page.locator('.phone-legend');
  const ring = page.locator('[data-bubble="phone"] circle.bubble-frame');
  const panel = sheet(page);

  for (const [width, height] of [[390, 844], [360, 780]]) {
    await page.setViewportSize({ width, height });
    for (const path of ['/', '/past/dotcom', '/past/housing']) {
      const maxHeight = path === '/' ? 24 : 48;
      await open(page, path);
      await page.evaluate(() => document.fonts.ready.then(() => null));
      await expect(legend).toBeVisible();
      await expect.poll(async () => {
        const key = await legend.boundingBox();
        const frame = await ring.boundingBox();
        const bottom = await panel.boundingBox();
        return !!(key && frame && bottom && frame.height > 0 && key.height <= maxHeight &&
          key.x >= 0 && key.x + key.width <= width &&
          key.y > frame.y + frame.height && key.y + key.height <= bottom.y);
      }, { message: `${path} at ${width}x${height}: legend should be at most ${maxHeight}px tall and fit within the viewport width between the ring and sheet` }).toBe(true);
    }
  }
});

for (const [width, height] of [[390, 844], [360, 780]]) {
  test(`phone at ${width}x${height}: page picker and docked timeline stay usable`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Phone layout');
    await page.setViewportSize({ width, height });
    await open(page, '/', middle);
    await page.evaluate(() => document.fonts.ready.then(() => null));
    const panel = sheet(page);
    const nav = page.locator('.map-top').getByRole('navigation', { name: 'Bubbles' });
    const pill = page.locator('.map-top .page-pill');
    await pill.tap();
    await expect(nav.locator('.phone-page-label')).toHaveText(['AI', 'Dot-com', 'Housing', 'Compare']);
    await expect(panel.locator('.phone-page-picker')).toHaveCount(0);
    await expect(nav.getByRole('link').first()).toHaveAttribute('aria-current', 'page');
    await pill.tap();

    const dragHandle = async (name: string, dy: number) => {
      const handle = await box(panel.getByRole('button', { name }), name);
      await page.mouse.move(center(handle), handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(center(handle), handle.y + handle.height / 2 + dy, { steps: 8 });
      await page.mouse.up();
    };
    const expectMapToFit = async () => {
      await expect.poll(async () => {
        const map = await page.locator('.map-bubble').boundingBox();
        const top = await page.locator('.map-top').boundingBox();
        const bottom = await panel.boundingBox();
        return !!(map && top && bottom && map.width > 0 && Math.abs(map.width - map.height) <= 1 &&
          map.x >= 0 && map.x + map.width <= width &&
          map.y >= top.y + top.height && map.y + map.height <= bottom.y);
      }, { message: 'The square map fits between the tab row and sheet' }).toBe(true);
    };

    await expectMapToFit();
    await dragHandle('Show less', 160);
    await expect(panel).toHaveAttribute('data-sheet-state', 'docked');
    await expect(panel.locator(':scope > :visible')).toHaveCount(3);
    await expect(panel.locator('.dock-title')).toHaveText(middle.title);
    await expect(currentCard(page)).toBeInViewport({ ratio: 1 });
    const controls = timeline(page).locator('.timeline-controls');
    await expect(controls).toBeInViewport({ ratio: 1 });
    await expect(controls.getByRole('button')).toHaveCount(6);
    for (const name of ['Back to the story', 'First day', 'Whole timeline', 'Switch to dark theme', 'Earlier', 'Later']) {
      await expect(controls.getByRole('button', { name, exact: true })).toBeEnabled();
    }
    await zoom(page).tap();
    await expect(zoom(page)).toHaveAttribute('aria-pressed', 'false');
    await step(page, 'Earlier', true).tap();
    await expect(panel.locator('.dock-title')).toHaveText(ai[ai.indexOf(middle) - 1].title);
    await step(page, 'Later', true).tap();
    await expect(panel.locator('.dock-title')).toHaveText(middle.title);
    await expectMapToFit();

    const tabs = await box(pill, 'Page picker');
    const wordmark = await box(page.locator('.wordmark-chip'), 'Wordmark');
    expect(wordmark.x + wordmark.width).toBeLessThan(tabs.x);
    expect(Math.abs(wordmark.y + wordmark.height / 2 - tabs.y - tabs.height / 2)).toBeLessThanOrEqual(1);
    expect(tabs.x + tabs.width).toBeLessThanOrEqual(width);
    for (const selector of ['.phone-legend', '.map-zoom', '.map-bubble']) {
      const below = await box(page.locator(selector), selector);
      expect(below.y, selector).toBeGreaterThanOrEqual(tabs.y + tabs.height);
    }

    await dragHandle('Show more', -160);
    await expect(panel).toHaveAttribute('data-sheet-state', 'open');
    await expect(panel.locator('[data-block="item"]')).toBeVisible();
    await expectMapToFit();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await panel.getByRole('button', { name: 'Show less' }).tap();
    await expect(panel).toHaveAttribute('data-sheet-state', 'docked');
    await expect(panel.locator('.dock-title')).toHaveText(middle.title);
    await panel.getByRole('button', { name: 'Show more' }).tap();
    await expect(panel).toHaveAttribute('data-sheet-state', 'open');

    for (const [name, path] of [['AI', '/'], ['Dot-com', '/past/dotcom/'], ['Housing', '/past/housing/'], ['Compare', '/compare/']]) {
      await pill.tap();
      const link = nav.getByRole('link', { name, exact: true });
      const target = await box(link, name);
      expect(target.height, name).toBeGreaterThanOrEqual(44);
      expect(target.width, name).toBeGreaterThanOrEqual(44);
      await link.tap();
      await expect.poll(() => new URL(page.url()).pathname).toBe(path);
      if (name !== 'Compare') {
        await expect(page.locator('body')).toHaveAttribute('data-mode', 'story');
        await pill.tap();
        await expect(nav.getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
        await pill.tap();
      }
    }
  });
}

for (const [width, height] of [[390, 844], [360, 780]]) {
  test(`phone at ${width}x${height}: news cards have separate tap targets and readable text`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Phone layout');
    const anchor = ai.find(item => item.date === '2023-10-17')!;
    await page.setViewportSize({ width, height });
    await open(page, `/?date=${anchor.date}`);
    await expect(daySlider(page)).toBeHidden();
    await expect(timeline(page).locator('[data-current-flag], .timeline-label, .timeline-dot, [data-timeline-summary]').filter({ visible: true })).toHaveCount(0);
    await expect(eventCards(page)).toHaveCount(7);
    const cards = await eventCards(page).evaluateAll(elements => elements.map(card => {
      const bounds = card.getBoundingClientRect();
      const date = card.querySelector('time')!.getBoundingClientRect();
      return { id: card.getAttribute('data-news'), x: bounds.x, width: bounds.width, height: bounds.height, top: bounds.top, bottom: bounds.bottom, dateTop: date.top, dateBottom: date.bottom, label: card.getAttribute('aria-label') };
    }));
    for (const [i, card] of cards.entries()) {
      const item = ai.find(entry => entry.id === card.id)!;
      expect(Math.min(card.width, card.height)).toBeGreaterThanOrEqual(44);
      expect(card.dateTop).toBeGreaterThanOrEqual(card.top);
      expect(card.dateBottom).toBeLessThanOrEqual(card.bottom);
      expect(card.label).toBe(`${dateText(item.date)}, ${item.title}`);
      if (i > 0) expect(card.x).toBeGreaterThanOrEqual(cards[i - 1].x + cards[i - 1].width);
    }
    const target = eventCards(page).last();
    const id = await target.getAttribute('data-news');
    await target.tap();
    await shown(page, ai.find(item => item.id === id)!);
    await expect(currentCard(page)).toBeInViewport({ ratio: 1 });
    await eventCards(page).first().focus();
    await page.keyboard.press('Tab');
    await expect(eventCards(page).nth(1)).toBeFocused();
    await expect(eventCards(page).nth(1)).toHaveCSS('box-shadow', 'rgb(30, 58, 138) 0px 0px 0px 2px inset');
  });
}

test('Phone timeline fits in 150px and Earlier and Later show the adjacent dates', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout');
  await page.setViewportSize({ width: 390, height: 844 });
  const previous = [...ai.slice(0, ai.indexOf(middle))].reverse().find(item => item.date !== middle.date)!;
  const next = ai[ai.indexOf(previous) + 1];
  await open(page, '/', next);
  expect((await box(timeline(page), 'Phone timeline including controls')).height).toBeLessThanOrEqual(150);
  await expect(progress(page)).toHaveCSS('height', '4px');
  await step(page, 'Earlier', true).tap();
  await expect(currentCard(page).locator('time')).toHaveText(dateText(previous.date));
  await expect(currentCard(page)).toBeInViewport({ ratio: 1 });
  await step(page, 'Later', true).tap();
  await expect(currentCard(page).locator('time')).toHaveText(dateText(next.date));
  await expect(currentCard(page)).toBeInViewport({ ratio: 1 });
});

test('Phone only: bottom sheet and control tap targets', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only');
  await open(page, '/', ai[0]);
  const region = sheet(page).getByRole('region', { name: 'Timeline', exact: true });
  await expect.soft(region, 'The bottom sheet should contain a named Timeline region').toBeVisible();
  await expect(region.getByText('Whole story', { exact: true })).toBeHidden();
  const controls = region.locator('.timeline-controls');
  const buttons = controls.getByRole('button');
  await expect(step(page, 'Earlier', true)).toBeDisabled();
  for (const { width, height } of [{ width: 390, height: 844 }, { width: 360, height: 780 }]) {
    await page.setViewportSize({ width, height });
    await expect(buttons).toHaveCount(6);
    const row = await box(controls, 'Phone control row');
    expect(row.x).toBeGreaterThanOrEqual(0);
    expect(row.x + row.width).toBeLessThanOrEqual(width);
    let right = row.x;
    for (const [index, button] of (await buttons.all()).entries()) {
      const rect = await box(button, 'Phone timeline tap target');
      const label = await button.getAttribute('aria-label');
      expect.soft(Math.min(rect.width, rect.height), `${label} at ${width}px`).toBeGreaterThanOrEqual(44);
      expect(inside(rect, row), `${label} fits the row at ${width}px`).toBe(true);
      expect(rect.x).toBeGreaterThanOrEqual(right);
      if (index === 0) expect(rect.x).toBe(row.x);
      right = rect.x + rect.width;
    }
    expect(right).toBe(row.x + row.width);
    await expect(step(page, 'Earlier', true)).toHaveAttribute('title', 'Earlier');
    await expect(step(page, 'Later', true)).toHaveAttribute('title', 'Later');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(currentCard(page)).toBeInViewport({ ratio: 1 });
});

test('Reduced motion', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (isMobile) {
    await open(page, '/', ai.at(-2)!);
    await step(page, 'Later', true).tap();
    await expect(currentCard(page)).toBeInViewport({ ratio: 1 });
    await shown(page, ai.at(-1)!);
    return;
  }
  const { during, end } = await laterMotion(page, isMobile, 50);
  expect(Math.abs(during - end), 'Handle should be at its final position after 50 ms').toBeLessThanOrEqual(1);
});

test('No console errors', async ({ page, isMobile }) => {
  const errors = recordErrors(page);
  for (const path of ['/', '/past/dotcom', '/past/housing']) {
    await test.step(path, async () => {
      await open(page, path);
      await expect(isMobile ? progress(page) : daySlider(page), `Explore timeline on ${path}`).toBeVisible();
      await page.waitForLoadState('networkidle');
    });
  }
  expect(errors).toEqual([]);
});

test('Favicon icons across all pages without console errors', async ({ page }) => {
  const errors = recordErrors(page);
  const faviconResponses: Array<{ url: string; status: number }> = [];
  page.on('response', response => {
    const pathname = new URL(response.url()).pathname;
    if (pathname === '/favicon.ico' || pathname === '/favicon.svg') {
      faviconResponses.push({ url: response.url(), status: response.status() });
    }
  });

  for (const [href, contentType] of [
    ['/favicon.ico', /^image\/(?:x-icon|vnd\.microsoft\.icon)\b/i],
    ['/favicon.svg', /^image\/svg\+xml\b/i],
  ] as const) {
    const response = await page.request.get(href);
    expect(response.status(), `${href} should return HTTP 200`).toBe(200);
    expect(response.headers()['content-type'] ?? '', `${href} content-type`).toMatch(contentType);
    expect((await response.body()).byteLength, `${href} should have a non-empty body`).toBeGreaterThan(0);
  }

  for (const path of ['/', '/past/dotcom', '/past/housing', '/compare', '/does-not-exist']) {
    await test.step(path, async () => {
      const before = errors.length;
      const response = await page.goto(path);
      expect(response?.status(), `${path} status`).toBe(path === '/does-not-exist' ? 404 : 200);
      await page.waitForLoadState('networkidle');

      await expect(page.locator('head link[rel="icon"][href="/favicon.ico"][sizes="32x32"]')).toHaveCount(1);
      await expect(page.locator('head link[rel="icon"][href="/favicon.svg"][type="image/svg+xml"]')).toHaveCount(1);

      const expected404Prefix = `${new URL('/does-not-exist', page.url()).href}: Failed to load resource: the server responded with a status of 404`;
      const stepErrors = errors.slice(before).filter(
        entry => !(path === '/does-not-exist' && entry.startsWith(expected404Prefix)),
      );
      expect(stepErrors, `Console/page errors on ${path}`).toEqual([]);
    });
  }

  for (const { url, status } of faviconResponses) {
    expect(status, `Browser favicon request ${url}`).toBeLessThan(400);
  }
});

test('Phone Compare keeps its heading hidden at 390x844', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Measures the phone Compare heading');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/compare/');
  await page.evaluate(() => document.fonts.ready.then(() => null));
  const heading = page.locator('.heading');
  await expect(heading).toBeVisible();
  await expect(heading.locator('> div:first-child')).toBeHidden();
  await expect(heading.getByRole('heading', { level: 1 })).toBeHidden();
  await expect(heading.locator('.segments')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('Compare guard', async ({ page }) => {
  const errors = recordErrors(page);
  await open(page, '/compare');
  await expect(page.getByRole('main')).toBeVisible();
  const play = page.getByRole('button', { name: /^(?:Play|Play comparison)$/i });
  const next = page.getByRole('button', { name: /^(?:Next(?: step| day| frame)?|Step(?: forward)?|Later)(?: \u2192)?$/i });
  if (await play.isVisible() || await next.isVisible()) {
    const main = page.getByRole('main');
    for (const control of [next, play]) {
      await expect(control, 'Compare playback control').toBeVisible();
      // Exclude the control captions themselves (e.g. Play becoming Pause).
      const display = () => main.evaluate(el => Array.from(el.querySelectorAll('p, output, svg text'))
        .filter(node => node.checkVisibility()).map(node => node.textContent).join('|'));
      const before = await display();
      await control.click();
      await expect.poll(display).not.toBe(before);
    }
  } else {
    // Today's Compare chooses snapshots rather than playing a timeline.
    const side = page.getByRole('region', { name: 'Side A', exact: true });
    const caption = side.getByText(/^(?:on )?\d{1,2} [A-Za-z]{3,4} \d{4} .* \d+ (?:companies|cos)$/);
    const before = await caption.innerText();
    await page.getByRole('button', { name: 'AI then vs AI now', exact: true }).click();
    await expect(caption).not.toHaveText(before);
    const snapshot = await caption.innerText();
    await page.getByRole('button', { name: /^Swap(?: sides)?$/ }).click();
    await expect(caption).not.toHaveText(snapshot);
  }
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
});
