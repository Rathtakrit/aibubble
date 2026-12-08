import { expect, test, type Locator, type Page } from '@playwright/test';
// @ts-expect-error node:fs has no types in this repo
import { readdirSync, readFileSync } from 'node:fs';
import aiNews from '../data/news.json' with { type: 'json' };
import aiDeals from '../data/deals.json' with { type: 'json' };
import dotcomNews from '../data/past/dotcom/news.json' with { type: 'json' };
import dotcomMeta from '../data/past/dotcom/meta.json' with { type: 'json' };
import housingNews from '../data/past/housing/news.json' with { type: 'json' };
import housingMeta from '../data/past/housing/meta.json' with { type: 'json' };
import { FIRST_CHAPTER_DAY, orderChapterFiles } from '../src/lib/story.ts';
import { publisherName } from '../src/lib/timeline.ts';

type NewsRow = { date: string; kind: string };

function readChapters(storyDir: string) {
  return orderChapterFiles(Object.fromEntries(
    readdirSync(storyDir)
      .filter((file: string) => /^[0-9][0-9]-.*\.md$/.test(file))
      .map((file: string) => [file, readFileSync(`${storyDir}/${file}`, 'utf8')]),
  ));
}

// A money item from the middle of a set's Explore timeline, which starts on the set's first day.
function middleMoneyDate(items: NewsRow[], firstDay: string) {
  const money = items.filter(item => item.kind === 'money' && item.date >= firstDay)
    .sort((a, b) => a.date.localeCompare(b.date));
  return money[Math.floor(money.length / 2)].date;
}

// Each bubble's page opens on its own story, read from its own folder.
const sets = [
  { name: 'AI', path: '/', chapters: readChapters('docs/story'), exploreDate: middleMoneyDate(aiNews.items, FIRST_CHAPTER_DAY) },
  {
    name: 'Dot-com', path: '/past/dotcom/', chapters: readChapters('docs/story/dotcom'),
    exploreDate: middleMoneyDate(dotcomNews.items, dotcomMeta.first_day),
  },
  {
    name: 'Housing', path: '/past/housing/', chapters: readChapters('docs/story/housing'),
    exploreDate: middleMoneyDate(housingNews.items, housingMeta.first_day),
  },
];
const chapters = sets[0].chapters;
const exploreDate = sets[0].exploreDate;
const formatDay = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const slider = (page: Page) => page.getByRole('slider', { name: 'Day', exact: true });
const currentCard = (page: Page) => page.locator('.phone-timeline-card[aria-current="true"]');
async function expectTimelineDay(page: Page, date: string) {
  const day = formatDay.format(new Date(date));
  if (await page.locator('.phone-timeline-progress').isVisible()) {
    await expect(page.getByRole('progressbar', { name: 'Position in the whole timeline' })).toHaveAttribute('aria-valuetext', day);
    await expect(slider(page)).toBeHidden();
  } else {
    await expect(slider(page)).toHaveAttribute('aria-valuetext', day);
  }
}
const story = (page: Page) => page.locator('[data-block="story"]').filter({ visible: true });

function recordErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

async function expectChapter(page: Page, number: number, list = chapters) {
  const chapter = list[number - 1];
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'story');
  await expect(page.locator('[data-bind="story-kicker"]:visible')).toHaveText(`Chapter ${number}`, { useInnerText: true });
  await expect(story(page).getByRole('heading', { name: chapter.title, exact: true })).toBeVisible();
  await expectTimelineDay(page, chapter.date);
  if (await currentCard(page).isVisible()) {
    await expect(currentCard(page)).toHaveAttribute('data-chapter', String(number));
    await expect(currentCard(page).locator('time')).toHaveText(formatDay.format(new Date(chapter.date)));
    await expect(currentCard(page)).toHaveAttribute(
      'aria-label',
      `Chapter ${number}: ${formatDay.format(new Date(chapter.date))}, ${chapter.title}`,
    );
  }
  return chapter;
}

async function expectExplore(page: Page, day: string) {
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'explore');
  await expect(story(page)).toHaveCount(0);
  await expectTimelineDay(page, day);
}

test('AI opens the story with bubble tabs but no separate Story tab or Mode switch', async ({ page, isMobile }) => {
  await page.goto('/');
  await expectChapter(page, 1);
  await expect(page.locator('.site-nav').getByRole('link', { name: 'Story', exact: true, includeHidden: true })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Mode', exact: true, includeHidden: true })).toHaveCount(0);
  if (isMobile) {
    await page.locator('.map-top .page-pill').tap();
    const tabs = page.locator('.map-top .phone-pages');
    await expect(tabs.getByRole('link', { name: 'AI', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(tabs.locator('.phone-page-label')).toHaveText(['AI', 'Dot-com', 'Housing', 'Compare']);
    await expect(page.locator('.sheet .phone-page-picker')).toHaveCount(0);
  } else {
    await expect(page.locator('.site-nav').getByRole('link', { name: 'AI', exact: true })).toHaveAttribute('aria-current', 'page');
  }
});

for (const set of sets) {
  test(`${set.name} opens its story; its chapters, picture, and sources follow Next`, async ({ page, isMobile }) => {
    const errors = recordErrors(page);
    const list = set.chapters;
    expect(list.length).toBeGreaterThan(0);
    await page.goto(`${set.path}?chapter=1`);
    await expectChapter(page, 1, list);
    await expect(page.getByText(/Chapters written with AI/i)).toHaveCount(0);

    const card = story(page);
    const navigation = isMobile ? page.locator('.timeline-controls') : card;
    const next = navigation.getByRole('button', { name: /^Next chapter/ });
    const explore = navigation.getByRole('button', { name: 'Explore any day', exact: true });
    if (isMobile) {
      const earlier = navigation.getByRole('button', { name: 'Earlier chapter', exact: true });
      await expectIconButton(earlier, 'Earlier chapter');
      await expect(earlier).toBeDisabled();
      if (list.length > 1) {
        await expectIconButton(next, 'Next chapter');
        await next.tap();
        await expectChapter(page, 2, list);
        await earlier.tap();
        await expectChapter(page, 1, list);
      }
    }
    for (let number = 1; number <= list.length; number++) {
      const chapter = await expectChapter(page, number, list);
      await expect(card.locator('[data-story-look]')).toHaveCount(0);
      await expect(card.getByText('In the picture')).toHaveCount(0);
      const sources = card.locator('[data-story-sources]');
      await expect(sources).toBeVisible();
      expect(chapter.sources.length).toBeGreaterThan(0);
      const names = chapter.sources.map(publisherName);
      const labels = names.map((name, index) => names.indexOf(name) === names.lastIndexOf(name)
        ? name : `${name} ${names.slice(0, index + 1).filter(other => other === name).length}`);
      await expect(sources.locator('.story-sources-label')).toHaveText('Sources');
      await expect(sources.getByRole('link')).toHaveText(labels.map(label => `${label} ↗`));
      for (const [index, label] of labels.entries()) {
        const link = sources.getByRole('link').nth(index);
        await expect(link).toHaveAccessibleName(`Source: ${label}, opens in a new tab`);
        await expect(link).toHaveAttribute('href', new URL(chapter.sources[index]).href);
        await expect(link).toHaveAttribute('target', '_blank');
        await expect(link).toHaveAttribute('rel', 'noopener');
      }
      for (const button of await card.getByRole('button').all()) {
        await expect(button).toBeVisible();
        const box = (await button.boundingBox())!;
        expect(Math.min(box.width, box.height), await button.innerText()).toBeGreaterThanOrEqual(44);
      }
      if (number < list.length) {
        if (isMobile) await next.tap();
        else await next.click();
      }
    }
    const desktopAi = !isMobile && set.name === 'AI';
    const exploreFromLastChapter = desktopAi
      ? page.locator('.timeline-controls').getByRole('button', { name: 'Explore any day', exact: true })
      : explore;
    if (desktopAi) {
      await expect(card.getByRole('button', { name: 'Will it pop? Guess →', exact: true })).toBeVisible();
      await expect(explore).toHaveCount(0);
      await expectIconButton(exploreFromLastChapter, 'Explore any day');
    }
    await expect(exploreFromLastChapter).toBeVisible();
    if (isMobile) {
      await expectIconButton(explore, 'Explore any day');
      const cards = page.getByRole('group', { name: 'Chapters' }).getByRole('button');
      await expect(cards).toHaveCount(Math.min(7, list.length));
      const zoom = navigation.locator('[data-action="timeline-zoom"]');
      await zoom.tap();
      await expect(cards).toHaveCount(list.length);
      await cards.first().tap();
      await expectChapter(page, 1, list);
      await cards.last().tap();
      await expectChapter(page, list.length, list);
    }
    // The worker must have drawn the bubble before checking for runtime errors.
    await expect(page.locator('[data-bubble] .bubble').filter({ visible: true }).first()).toBeVisible();
    if (isMobile) await explore.tap();
    else await exploreFromLastChapter.click();
    await expectExplore(page, list.at(-1)!.date);
    expect(errors).toEqual([]);
  });

  test(`${set.name}: Explore day by day opens the chapter's day, and ?date= opens Explore`, async ({ page }) => {
    const errors = recordErrors(page);
    const chapter = set.chapters[Math.min(2, set.chapters.length - 1)];
    await page.goto(`${set.path}?chapter=${chapter.number}`);
    await expectChapter(page, chapter.number, set.chapters);
    await page.locator('.timeline-controls [data-action="story-explore"]').click();
    await expect(page).toHaveURL(new RegExp(`\\?date=${chapter.date}$`));
    await expectExplore(page, chapter.date);

    await page.goto(`${set.path}?date=${set.exploreDate}`);
    await expectExplore(page, set.exploreDate);
    expect(errors).toEqual([]);
  });
}

test('Dot-com chapter 1 names its tiny players beside their rings', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/past/dotcom/?chapter=1');
  await expectChapter(page, 1, sets[1].chapters);
  await page.evaluate(() => document.fonts.ready.then(() => null));

  const map = page.locator('svg[data-bubble]:visible');
  const labels = map.locator('.bubble-outside-name:visible');
  const expectedPlayers = [['netscape', 'Netscape'], ['amazon', 'Amazon'], ['yahoo', 'Yahoo']];
  for (const [id, name] of expectedPlayers) {
    const label = map.locator(`.bubble[data-id="${id}"] .bubble-outside-name`);
    await expect(label).toBeVisible();
    await expect(label).toHaveText(new RegExp(`^${name}`, 'i'));
  }

  const ringed = map.locator('.bubble:visible').filter({
    has: page.locator('.bubble-circle[style*="stroke-width: 2px"]'),
  });
  const unnamed = ringed.filter({ hasNot: page.locator('.bubble-name:visible') });
  const unnamedIds = await unnamed.evaluateAll(bubbles => bubbles.map(bubble => bubble.getAttribute('data-id')));
  expect(unnamedIds).toEqual(expect.arrayContaining(expectedPlayers.map(([id]) => id)));
  await expect(labels).toHaveCount(unnamedIds.length);
  for (const bubble of await unnamed.all()) {
    const label = bubble.locator('.bubble-outside-name');
    await expect(label).toBeVisible();
    await expect(label).toHaveText(/\S/);
    await expect(label).toHaveAttribute('aria-hidden', 'true');
  }

  const boxes = await labels.evaluateAll(elements => elements.map(label => ({
    name: label.textContent,
    label: label.getBoundingClientRect().toJSON() as DOMRect,
    ring: label.parentElement!.querySelector('.bubble-circle')!.getBoundingClientRect().toJSON() as DOMRect,
  })));
  const frame = (await map.locator('.bubble-frame').boundingBox())!;
  const cx = frame.x + frame.width / 2;
  const cy = frame.y + frame.height / 2;
  for (const { name, label, ring } of boxes) {
    expect(label.right < ring.left || label.left > ring.right, `${name} is beside its ring`).toBe(true);
    expect(Math.abs(label.top + label.height / 2 - ring.top - ring.height / 2)).toBeLessThan(1);
    expect(Math.hypot(
      Math.max(Math.abs(label.left - cx), Math.abs(label.right - cx)),
      Math.max(Math.abs(label.top - cy), Math.abs(label.bottom - cy)),
    ), `${name} is inside the round map`).toBeLessThan(frame.width / 2);
    for (const other of boxes) {
      if (other.label === label) continue;
      expect(label.right <= other.label.left || label.left >= other.label.right ||
        label.bottom <= other.label.top || label.top >= other.label.bottom,
      `${name} does not overlap ${other.name}`).toBe(true);
      const x = other.ring.left + other.ring.width / 2;
      const y = other.ring.top + other.ring.height / 2;
      expect(Math.hypot(Math.max(label.left - x, 0, x - label.right),
        Math.max(label.top - y, 0, y - label.bottom)), `${name} clears the ${other.name} ring`)
        .toBeGreaterThan(other.ring.width / 2 + 1);
    }
  }
});

for (const { width, height, floor } of [
  { width: 390, height: 844, floor: 300 }, { width: 360, height: 780, floor: 260 },
]) {
  for (const set of sets) {
    test(`${set.name} Story map and controls fit at ${width}x${height}`, async ({ page, isMobile }) => {
      test.skip(!isMobile, 'Measures the phone Story layout');
      await page.setViewportSize({ width, height });
      const panel = page.locator('.sheet');
      const map = page.locator('.map-bubble svg.bubble-svg');
      const timeline = panel.locator('.phone-timeline-events');
      const controls = panel.locator('.timeline-controls');
      const next = controls.locator('[data-timeline-next]');

      for (const chapter of set.chapters) {
        const path = `${set.path}?chapter=${chapter.number}`;
        await test.step(path, async () => {
          await page.goto(path);
          await expectChapter(page, chapter.number, set.chapters);
          await page.evaluate(() => document.fonts.ready.then(() => null));
          await expect(story(page).locator('.sheet-title')).toHaveCSS('font-size', '30px');
          await expect.poll(async () => (await map.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(floor);
          await expect(timeline).toBeInViewport({ ratio: 1 });
          expect((await timeline.boundingBox())!.height).toBeLessThanOrEqual(80);
          await expect(currentCard(page)).toBeInViewport({ ratio: 1 });
          await expect(controls).toBeInViewport({ ratio: 1 });
          await expect(next).toHaveAccessibleName(chapter === set.chapters.at(-1) ? 'Explore any day' : 'Next chapter');
          const before = (await controls.boundingBox())!;

          const scroll = await story(page).evaluate(el => {
            const last = el.querySelector('[data-bind="story-text"] p:last-child')!;
            const overflow = el.scrollHeight - el.clientHeight;
            el.scrollTop = el.scrollHeight;
            const text = last.getBoundingClientRect();
            const area = el.getBoundingClientRect();
            return {
              overflow, offset: el.scrollTop,
              lastLineVisible: text.bottom <= area.bottom + 1 && text.bottom > area.top,
              sheetOffset: el.parentElement!.scrollTop,
              pageOffset: window.scrollY,
              pageOverflow: document.documentElement.scrollHeight - window.innerHeight,
            };
          });
          expect(scroll.overflow, `${path} should fit without scrolling`).toBe(0);
          expect(Math.abs(scroll.offset - scroll.overflow)).toBeLessThanOrEqual(1);
          expect(scroll.lastLineVisible).toBe(true);
          expect(scroll.sheetOffset).toBe(0);
          expect(scroll.pageOffset).toBe(0);
          expect(scroll.pageOverflow).toBeLessThanOrEqual(0);
          expect((await controls.boundingBox())!.y).toBeCloseTo(before.y, 0);
        });
      }
    });
  }
}

test('Phone chapter 5 opens and docks by dragging at 390x844', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Drags the phone Story sheet');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?chapter=5');
  await expectChapter(page, 5);
  const panel = page.locator('.sheet');
  const handle = panel.locator('[data-sheet-handle]');
  const drag = async (dy: number) => {
    const { x, y, width, height } = (await handle.boundingBox())!;
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2, y + height / 2 + dy, { steps: 8 });
    await page.mouse.up();
    await expect(panel).not.toHaveClass(/is-dragging|is-snapping/);
  };

  await expect(panel).toHaveAttribute('data-sheet-state', 'open');
  await drag(230);
  await expect(panel).toHaveAttribute('data-sheet-state', 'docked');
  await expect(story(page)).toHaveCount(0);
  await drag(-230);
  await expect(panel).toHaveAttribute('data-sheet-state', 'open');
  await expect(story(page).locator('[data-bind="story-text"] p').first()).toBeInViewport();
  await expect(panel.locator('.timeline-controls')).toBeInViewport({ ratio: 1 });
  await drag(230);
  await expect(panel).toHaveAttribute('data-sheet-state', 'docked');
});

test('Chapter 5 sources match Explore styling and All chapters returns to the chapter', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const item = aiNews.items.find(entry => entry.id === '2026-11-06-openai-closes-11bn-at-1-25tn')!;
  await page.goto(`/?news=${item.id}`);
  await expectExplore(page, item.date);
  const exploreSource = page.locator('[data-bind="source"]:visible');
  await expect(exploreSource).toHaveText(`${publisherName(item.source)} · ${formatDay.format(new Date(item.date))} ↗`);
  await expect(exploreSource).toHaveCSS('text-decoration-line', 'underline');
  await expect(exploreSource).toHaveCSS('text-decoration-thickness', '1px');
  await expect(exploreSource).toHaveCSS('text-underline-offset', '3px');
  const exploreColor = await exploreSource.evaluate(el => getComputedStyle(el).color);

  await page.goto('/?chapter=5');
  const chapter = await expectChapter(page, 5);
  const links = story(page).locator('[data-story-sources]').getByRole('link');
  await expect(links).toHaveText(['SoftBank ↗', 'TechCrunch ↗']);
  for (const [index, source] of chapter.sources.entries()) {
    const link = links.nth(index);
    await expect(link).toHaveCSS('text-decoration-line', 'underline');
    await expect(link).toHaveCSS('font-size', '13px');
    await expect(link).toHaveCSS('color', exploreColor);
    const url = new URL(source).href;
    await page.context().route(url, route => route.fulfill({ body: 'Source' }));
    const [popup] = await Promise.all([page.waitForEvent('popup'), isMobile ? link.tap() : link.click()]);
    await expect(popup).toHaveURL(url);
    await popup.close();
  }

  await story(page).getByRole('button', { name: 'All chapters', exact: true }).click();
  const list = page.locator('[data-block="story-list"]:visible');
  await expect(list).toBeVisible();
  await list.getByRole('button', { name: 'Close the story', exact: true }).click();
  await expect(list).toHaveCount(0);
  await expectChapter(page, 5);
});

test('Phone chapter 5 uses the Explore kicker style at 390x844', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Compares the phone kickers');
  await page.setViewportSize({ width: 390, height: 844 });
  const kickerStyle = (kicker: Locator) => kicker.evaluate(el => {
    const { color, fontSize, fontWeight, letterSpacing, marginTop, textTransform } = getComputedStyle(el);
    return { color, fontSize, fontWeight, letterSpacing, marginTop, textTransform, x: el.getBoundingClientRect().x };
  });
  await page.goto('/?news=2026-11-06-openai-closes-11bn-at-1-25tn');
  const exploreKicker = page.locator('[data-bind="kicker-phone"]:visible');
  await expect(exploreKicker).toBeVisible();
  const expected = await kickerStyle(exploreKicker);
  const item = page.locator('.sheet [data-block="item"]');
  const title = item.locator('.sheet-title');
  await expect(title).toHaveCSS('font-size', '30px');
  await expect(title).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  const headline = (await title.boundingBox())!;
  const kicker = (await exploreKicker.boundingBox())!;
  const summary = (await item.locator('.summary').boundingBox())!;
  expect(headline.y).toBeGreaterThanOrEqual(kicker.y + kicker.height);
  expect(summary.y).toBeGreaterThanOrEqual(headline.y + headline.height);
  await page.goto('/?chapter=5');
  await expectChapter(page, 5);
  expect(await kickerStyle(story(page).locator('[data-bind="story-kicker"]'))).toEqual(expected);
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
  test(`Explore news keeps its typography at ${viewport.width}x${viewport.height}`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'Measures desktop Explore');
    await page.setViewportSize(viewport);
    await page.goto('/?news=2026-11-06-openai-closes-11bn-at-1-25tn');
    await expect(page.locator('body')).toHaveAttribute('data-mode', 'explore');
    const title = page.locator('.layout-desktop [data-block="item"] .big-heading');
    await expect(title).toBeVisible();
    expect(await title.evaluate(el => getComputedStyle(el).textAlign)).toMatch(/^(left|start)$/);
    expect(await title.evaluate(el => parseFloat(getComputedStyle(el).fontSize)))
      .toBeCloseTo(Math.min(84, viewport.width * 0.06), 1);
  });
}

test('Phone Explore fits longest news items without scrolling', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Measures the phone Explore layout');
  for (const { width, height } of [{ width: 390, height: 844 }, { width: 360, height: 780 }]) {
    await page.setViewportSize({ width, height });
    for (const [path, items] of [
      ['/', aiNews.items],
      ['/past/dotcom/', dotcomNews.items],
      ['/past/housing/', housingNews.items],
    ] as const) {
      const longest = items
        .filter(item => item.kind === 'money')
        .sort((a, b) => (b.title.length + b.summary.length) - (a.title.length + a.summary.length))[0];
      await page.goto(`${path}?news=${longest.id}`);
      await expectExplore(page, longest.date);
      await page.evaluate(() => document.fonts.ready.then(() => null));
      const metrics = await page.evaluate(() => {
        const panel = document.querySelector('.sheet')!;
        return {
          sheetOverflow: panel.scrollHeight - panel.clientHeight,
          pageOverflow: document.documentElement.scrollHeight - window.innerHeight,
        };
      });
      expect(metrics.sheetOverflow, `${path} ${longest.id} at ${width}x${height}`).toBe(0);
      expect(metrics.pageOverflow, `${path} ${longest.id} page at ${width}x${height}`).toBeLessThanOrEqual(0);
    }
  }
});

for (const set of sets) {
  for (const viewport of [{ width: 1024, height: 768 }, { width: 1280, height: 720 }, { width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
    test(`${set.name} Story titles are left aligned and chapters fit at ${viewport.width}x${viewport.height}`, async ({ page, isMobile }) => {
      test.skip(isMobile, 'Measures the desktop Story layout');
      await page.setViewportSize(viewport);

      const card = story(page);
      const frame = page.locator('[data-bubble] circle.bubble-frame').filter({ visible: true });
      const zoom = page.locator('.bubble-column [data-zoom="fit"]').filter({ visible: true });
      const measuredChapters = viewport.height === 720 || viewport.width < 1100
        ? set.chapters.filter(({ number }) => set.name === 'AI' ? [1, 5, 11].includes(number) : number === 1)
        : set.chapters;
      for (const chapter of measuredChapters) {
        const label = `${set.name} chapter ${chapter.number} (${chapter.title})`;
        await page.goto(`${set.path}?chapter=${chapter.number}`);
        await expectChapter(page, chapter.number, set.chapters);
        await page.evaluate(() => document.fonts.ready.then(() => null));

        const title = card.getByRole('heading', { name: chapter.title, exact: true });
        await expect(title).toHaveCSS('text-align', 'left');
        const fontSize = await title.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
        expect(fontSize).toBeGreaterThanOrEqual(viewport.width >= 1048 ? 44 : 36);
        expect(fontSize).toBeLessThanOrEqual(Math.min(84, viewport.width * 0.06) + 0.01);

        const titleBox = (await title.boundingBox())!;
        const columnBox = (await page.locator('.story-column:visible').boundingBox())!;
        const kickerBox = (await page.locator('.kicker[data-bind="story-kicker"]:visible').boundingBox())!;
        const bodyBox = (await card.locator('.chapter-text').boundingBox())!;
        const sourcesBox = (await card.locator('[data-story-sources]').boundingBox())!;
        const buttonsBox = (await card.locator('.button-row').boundingBox())!;
        const cardBox = (await card.boundingBox())!;
        const timelineBox = (await page.locator('.layout-desktop > .timeline').boundingBox())!;
        for (const box of [kickerBox, titleBox, bodyBox, sourcesBox, buttonsBox]) {
          expect(Math.abs(box.x - columnBox.x), `${label} left edge`).toBeLessThanOrEqual(1);
        }
        expect(Math.abs(kickerBox.y - columnBox.y - (columnBox.y + columnBox.height - cardBox.y - cardBox.height)),
          `${label} vertical centring`).toBeLessThanOrEqual(1);
        expect(sourcesBox.y - (bodyBox.y + bodyBox.height), `${label} sources gap`).toBeCloseTo(8, 0);
        expect(buttonsBox.y, `${label} button row clears text`).toBeGreaterThanOrEqual(sourcesBox.y + sourcesBox.height);
        expect(cardBox.y + cardBox.height, `${label} card clears timeline`).toBeLessThanOrEqual(timelineBox.y);

        await expect(frame).toBeVisible();
        await expect(zoom).toBeVisible();
        await expect.poll(async () => {
          const circle = (await frame.boundingBox())!;
          const button = (await zoom.boundingBox())!;
          return Math.abs((button.y + button.height) - (circle.y + circle.height));
        }, { message: `${label} zoom button should align with the circle bottom` }).toBeLessThanOrEqual(2);

        await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), {
          message: `${label} should fit without page scroll`,
        }).toBeLessThanOrEqual(0);
      }
    });
  }
}

test('Desktop chapter navigation and the chapter list still open the selected chapter', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Exercises the desktop chapter buttons');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?chapter=5');
  await expectChapter(page, 5);
  await story(page).locator('[data-action="chapter-earlier"]').click();
  await expectChapter(page, 4);
  await story(page).locator('[data-action="chapter-next"]').click();
  await expectChapter(page, 5);
  await story(page).getByRole('button', { name: 'All chapters', exact: true }).click();
  await page.locator('[data-block="story-list"]:visible .chapter-row[data-chapter="1"]').click();
  await expectChapter(page, 1);
});

test('The final AI chapters have separate dots and the marker follows chapter 11', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Measures the desktop timeline');
  await page.setViewportSize({ width: 1280, height: 800 });

  const timeline = page.locator('[data-timeline]');
  const dot = (number: number) => timeline.locator(`[data-chapter="${number}"]`);
  const marker = timeline.locator('[data-timeline-current]');
  const chapter10 = dot(10).locator('.dot');
  const chapter11 = dot(11).locator('.dot');
  const centerX = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return box.x + box.width / 2;
  };

  for (const number of [10, 11]) {
    await page.goto(`/?chapter=${number}`);
    const chapter = await expectChapter(page, number);
    await expect(dot(number)).toHaveClass(/\bis-current\b/);
    await expect(chapter10).toBeVisible();
    await expect(chapter11).toBeVisible();
    await expect.poll(async () => (await centerX(chapter11)) - (await centerX(chapter10))).toBeGreaterThan(4);
    if (number === 11) {
      await expect(marker).toContainText(`You are here · ${formatDay.format(new Date(chapter.date))}`);
      await expect.poll(async () => Math.abs((await centerX(marker)) - (await centerX(chapter11)))).toBeLessThanOrEqual(12);
      await expect(page.locator('[data-timeline-summary]')).toContainText(`→ ${formatDay.format(new Date(chapter.date))}`);
    }
  }
});

test('Chapter steps keep a steady zoom and the focus button toggles player zoom', async ({ page, isMobile }) => {
  await page.goto('/?chapter=1');
  await expectChapter(page, 1);

  const navigation = isMobile ? page.locator('.timeline-controls') : story(page);
  const next = navigation.getByRole('button', { name: /^Next chapter/ });
  const bubble = page.locator('svg[data-bubble]').filter({ visible: true });
  const scene = bubble.locator('g.scene');
  const scale = async () => {
    await page.waitForTimeout(1200);
    return scene.evaluate(g => new DOMMatrix(getComputedStyle(g).transform).a);
  };
  await expect(bubble.locator('.bubble').first()).toBeVisible();
  const firstScale = await scale();
  for (let number = 2; number <= 4; number++) {
    if (isMobile) await next.tap();
    else await next.click();
    await expectChapter(page, number);
    expect(Math.abs(await scale() - firstScale), `chapter ${number} scale`).toBeLessThanOrEqual(0.01);
  }
  const hasFadedBubble = await bubble.locator('.bubble').evaluateAll(groups => groups.some(group => {
    const opacity = Number(getComputedStyle(group).opacity);
    return opacity > 0 && opacity < 1;
  }));
  expect(hasFadedBubble, 'chapter 4 fades non-player bubbles without zooming').toBe(true);

  const focus = page.locator('[data-zoom="fit"]').filter({ visible: true });
  await expect(focus).toHaveAccessibleName('Focus on the players');
  if (isMobile) await focus.tap();
  else await focus.click();
  expect(await scale()).toBeGreaterThan(firstScale);

  await expect(focus).toHaveAccessibleName('Show the whole bubble');
  if (isMobile) await focus.tap();
  else await focus.click();
  expect(Math.abs(await scale() - firstScale)).toBeLessThanOrEqual(0.01);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }, { width: 390, height: 844 }]) {
  test(`Story source hit areas stay separate at ${viewport.width}x${viewport.height}`, async ({ page, isMobile }) => {
    test.skip(isMobile !== (viewport.width < 900), 'Uses the project for this layout');
    await page.setViewportSize(viewport);

    const card = story(page);
    const links = card.locator('[data-story-sources]').getByRole('link');
    const text = card.locator('.chapter-text');
    const buttons = isMobile ? page.locator('.sheet .timeline-controls') : card.locator('.button-row');
    for (const [set, number] of [[sets[0], 11], [sets[0], 5], [sets[1], 9]] as const) {
      await test.step(`${set.name} chapter ${number}`, async () => {
        await page.goto(`${set.path}?chapter=${number}`);
        const chapter = await expectChapter(page, number, set.chapters);
        await page.evaluate(() => document.fonts.ready.then(() => null));
        // The layout worker triggers a render that replaces the source anchors.
        await expect(page.locator('[data-bubble] .bubble:visible').first()).toBeVisible();
        await expect(links).toHaveCount(chapter.sources.length);
        await expect(text).toBeVisible();
        await expect(buttons).toBeVisible();

        const metrics = await card.evaluate((panel, phone) => {
          const sources = [...panel.querySelectorAll('[data-story-sources] a')];
          const text = panel.querySelector('.chapter-text')!;
          const buttons = phone ? panel.parentElement!.querySelector('.timeline-controls')! : panel.querySelector('.button-row')!;
          return sources.map((source, index) => {
            if (phone) {
              // Centre the whole link in the chapter scrollport, not in the window.
              const link = source.getBoundingClientRect();
              const area = panel.getBoundingClientRect();
              panel.scrollTop += link.top + link.height / 2 - (area.top + panel.clientHeight / 2);
            }
            const box = source.getBoundingClientRect();
            const area = panel.getBoundingClientRect();
            const withinScrollport = !phone || (box.top >= area.top && box.bottom <= area.bottom);
            const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            const neighbours = [
              { element: text, name: 'chapter text' },
              { element: buttons, name: 'button row' },
              ...sources.slice(index + 1).map(element => ({ element, name: element.textContent })),
            ];
            const overlaps = neighbours.filter(({ element }) => {
              const other = element.getBoundingClientRect();
              return box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top;
            }).map(({ name }) => name);
            return {
              label: source.textContent, height: box.height, withinScrollport,
              hit: hit?.closest('a') === source, hitTag: hit?.tagName, overlaps,
            };
          });
        }, isMobile);
        expect(metrics).toHaveLength(chapter.sources.length);
        for (const { label, height, withinScrollport, hit, hitTag, overlaps } of metrics) {
          expect(height, `${label} target height`).toBeGreaterThanOrEqual(isMobile ? 44 : 24);
          if (!isMobile) expect(height, `${label} target height`).toBeLessThanOrEqual(28);
          expect(withinScrollport, `${label} fits inside the chapter scrollport`).toBe(true);
          expect(hit, `${label} centre hits its own link (hit ${hitTag ?? 'nothing'})`).toBe(true);
          expect(overlaps, `${label} overlaps another element`).toEqual([]);
        }
        if (!isMobile) {
          const overflow = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
          expect(overflow).toBeLessThanOrEqual(0);
        }
      });
    }
  });
}

test('linked chapter lights its eligible money lines only', async ({ page }) => {
  // This chapter also has unlisted money lines between its players.
  const chapter = chapters.find(entry => entry.file.endsWith('-the-circle.md'))!;
  const keys = new Set(aiDeals.items
    .filter(deal => chapter.links.includes(deal.id) && deal.date <= chapter.date)
    .map(deal => `${deal.from}|${deal.to}|${deal.kind}`));
  expect(keys.size).toBeGreaterThan(0);
  await page.goto(`/?chapter=${chapter.number}`);
  await expectChapter(page, chapter.number);
  const arrows = page.locator('[data-bubble]:visible .bubble-arrow');
  await expect.poll(() => arrows.evaluateAll(groups => groups.filter(group =>
    (group as SVGElement).style.opacity === '1' &&
    getComputedStyle(group.querySelector('.bubble-arrow-head')!).display !== 'none',
  ).length)).toBe(keys.size);
  expect(await arrows.count()).toBeGreaterThan(keys.size);
});

test('Explore opens on the chapter day or on an explicit date, and bubble tabs reopen chapter 1', async ({ page, isMobile }) => {
  const errors = recordErrors(page);
  const chapter = chapters[Math.min(2, chapters.length - 1)];
  await page.goto(`/?chapter=${chapter.number}`);
  await expectChapter(page, chapter.number);
  await page.locator('.timeline-controls [data-action="story-explore"]').click();
  await expect(page).toHaveURL(new RegExp(`\\?date=${chapter.date}$`));
  await expectExplore(page, chapter.date);

  await page.goto(`/?date=${exploreDate}`);
  await expectExplore(page, exploreDate);
  const choosePage = async (name: string) => {
    if (isMobile) await page.locator('.map-top .page-pill').tap();
    await page.getByRole('link', { name, exact: true }).click();
  };
  await choosePage('Dot-com');
  await expectChapter(page, 1, sets[1].chapters);
  await choosePage('AI');
  await expectChapter(page, 1);

  for (const set of sets.slice(1)) {
    // Leave each past bubble with a saved Explore address, then use tabs to revisit it.
    await page.goto(`${set.path}?date=${set.exploreDate}`);
    await expectExplore(page, set.exploreDate);
    await choosePage('AI');
    await expectChapter(page, 1);
    await choosePage(set.name);
    await expectChapter(page, 1, set.chapters);
  }

  await page.goto('/');
  await expectChapter(page, 1);
  await expect(page.locator('[data-bubble] .bubble').filter({ visible: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

async function expectIconButton(button: Locator, label: string) {
  await expect(button).toBeVisible();
  await expect(button).toHaveText('', { useInnerText: true });
  await expect(button).toHaveAttribute('aria-label', label);
  await expect(button).toHaveAttribute('title', label);
  await expect(button.locator('svg')).toBeVisible();
  const rect = (await button.boundingBox())!;
  expect(rect.width, `${label} width`).toBeGreaterThanOrEqual(44);
  expect(rect.height, `${label} height`).toBeGreaterThanOrEqual(44);
}

test('The compass and book take turns in the same timeline slot', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const first = await expectChapter(page, 1);
  await page.evaluate(() => document.fonts.ready.then(() => null));

  const controls = page.locator('.timeline-controls');
  const compass = controls.locator('[data-action="story-explore"]');
  const book = controls.locator('[data-action="timeline-story"]');
  await expect(page.locator('[data-action="story-explore"]')).toHaveCount(1);
  await expectIconButton(compass, 'Explore day by day');
  await expect(book).toBeHidden();
  await compass.focus();
  await page.keyboard.press('Tab');
  await expect(compass).not.toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(compass).toBeFocused();

  if (isMobile) await expect(controls).toBeInViewport({ ratio: 1 });
  const storyBox = (await compass.boundingBox())!;
  await compass.click();
  await expectExplore(page, first.date);
  await expect(compass).toBeHidden();
  await expectIconButton(book, 'Back to the story');
  const exploreBox = (await book.boundingBox())!;
  expect(Math.abs(exploreBox.x - storyBox.x), 'timeline slot x').toBeLessThanOrEqual(2);
  expect(Math.abs(exploreBox.y - storyBox.y), 'timeline slot y').toBeLessThanOrEqual(2);

  await book.click();
  await expectChapter(page, 1);
  await expect(compass).toBeVisible();
  await expect(book).toBeHidden();
});

test('Back to the story returns to chapter 4 even after stepping Earlier in Explore', async ({ page, isMobile }) => {
  await page.goto('/?chapter=1');
  await expectChapter(page, 1);

  const controls = page.locator('.timeline-controls');
  const navigation = isMobile ? controls : story(page);
  const next = navigation.getByRole('button', { name: /^Next chapter/ });
  const explore = controls.locator('[data-action="story-explore"]');
  const back = controls.getByRole('button', { name: 'Back to the story', exact: true });
  const earlier = page.locator('[data-action="earlier"]').filter({ visible: true }).first();

  for (let number = 2; number <= 4; number++) {
    if (isMobile) await next.tap();
    else await next.click();
    await expectChapter(page, number);
  }

  if (isMobile) await explore.tap();
  else await explore.click();
  await expectExplore(page, chapters[3].date);
  if (isMobile) await back.tap();
  else await back.click();
  await expectChapter(page, 4);

  if (isMobile) await explore.tap();
  else await explore.click();
  await expectExplore(page, chapters[3].date);
  if (isMobile) await earlier.tap();
  else await earlier.click();
  await expect(page).toHaveURL(/[?&]news=/);
  if (isMobile) await back.tap();
  else await back.click();
  await expectChapter(page, 4);
});

test('Explore and Story switch modes with labelled icon buttons', async ({ page }) => {
  await page.goto(`/?date=${exploreDate}`);
  await expectExplore(page, exploreDate);
  const controls = page.locator('.timeline-controls');
  const button = (name: string) => controls.getByRole('button', { name, exact: true });
  const back = button('Back to the story');
  await expectIconButton(back, 'Back to the story');
  await expectIconButton(button('First day'), 'First day');
  const whole = button('Whole timeline');
  await expectIconButton(whole, 'Whole timeline');
  await whole.click();
  await expectIconButton(button('Zoom in'), 'Zoom in');

  await back.click();
  await expect(page).toHaveURL(/\?chapter=1$/);
  const first = await expectChapter(page, 1);
  const explore = button('Explore day by day');
  await expectIconButton(explore, 'Explore day by day');
  await explore.click();
  await expectExplore(page, first.date);
});

test('Opening a company from Story and pressing Back returns to that chapter', async ({ page, isMobile }) => {
  await page.goto('/?chapter=3');
  const chapter = await expectChapter(page, 3);
  const bubble = page.locator('[data-bubble]:visible .bubble[data-id="nvidia"]');
  await expect(bubble).toBeVisible();
  if (isMobile) await bubble.tap();
  else await bubble.click();
  await expect(page.locator('[data-block="company"]:visible')).toBeVisible();
  await expect(page.locator('[data-bind="company-name"]:visible')).toHaveText('Nvidia');
  const back = page.locator('[data-action="company-back"]:visible');
  if (isMobile) await back.tap();
  else await back.click();
  await expectChapter(page, 3);
  await expect(page).toHaveURL(/\?chapter=3$/);
  await expect(story(page).getByRole('heading', { name: chapter.title, exact: true })).toBeVisible();
});

test('First day in Story mode returns to chapter 1 on desktop too', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Phone already returns to chapter 1');
  await page.goto('/?chapter=5');
  await expectChapter(page, 5);
  const start = page.locator('.timeline-controls [data-action="timeline-start"]');
  await expect(start).toBeEnabled();
  await start.click();
  await expectChapter(page, 1);
  await expect(page).toHaveURL(/\?chapter=1$/);
  await expect(start).toBeDisabled();
});

test('Ringed players too narrow for inside text show an outside label (Lehman and Lucent)', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Measures desktop outside labels where the frame has room beside the rings');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [path, id, labelText] of [
    ['/past/housing/?chapter=7', 'lehman-brothers', 'Lehman Brothers'],
    ['/past/dotcom/?chapter=6', 'lucent', 'Lucent Technologies'],
  ]) {
    await page.goto(path);
    const bubble = page.locator(`[data-bubble]:visible .bubble[data-id="${id}"]`);
    await expect(bubble).toBeVisible();
    await expect(bubble.locator('.bubble-outside-name')).toBeVisible();
    await expect(bubble.locator('.bubble-outside-name')).toHaveText(labelText);
  }
});

test('Private company bubbles stay vertically centred without an empty ticker gap when zoomed', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Measures desktop zoomed bubble geometry');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?chapter=11');
  const svg = page.locator('[data-bubble="desktop"]');
  const openai = svg.locator('.bubble[data-id="openai"]');
  await expect(openai).toBeVisible();
  await svg.focus();
  await page.keyboard.press('+');
  await page.keyboard.press('+');
  const geometry = await openai.evaluate(group => {
    const circle = group.querySelector('.bubble-circle')!;
    const logo = group.querySelector<SVGGElement>('.bubble-logo')!;
    const name = group.querySelector<SVGTextElement>('.bubble-name')!;
    const value = group.querySelector<SVGTextElement>('.bubble-value')!;
    const cy = Number(circle.getAttribute('cy'));
    const mid = (Number(name.getAttribute('y')) + Number(value.getAttribute('y'))) / 2;
    return {
      logoHidden: logo.style.display === 'none',
      nameVisible: name.style.display !== 'none',
      valueVisible: value.style.display !== 'none',
      offset: Math.abs(mid - cy),
    };
  });
  expect(geometry.logoHidden).toBe(true);
  expect(geometry.nameVisible).toBe(true);
  expect(geometry.valueVisible).toBe(true);
  expect(geometry.offset).toBeLessThan(0.5);
});

test('Focus button zooms in on post-burst past chapters', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Measures desktop zoom transform');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const path of ['/past/dotcom/?chapter=7', '/past/housing/?chapter=7']) {
    await page.goto(path);
    const scene = page.locator('[data-bubble="desktop"] g.scene');
    await expect(page.locator('[data-bubble="desktop"] .bubble').first()).toBeVisible();
    const before = await scene.evaluate(g => new DOMMatrix(getComputedStyle(g).transform).a);
    const focus = page.locator('.layout-desktop [data-zoom="fit"]');
    await focus.click();
    const after = await scene.evaluate(g => new DOMMatrix(getComputedStyle(g).transform).a);
    expect(after, `${path} should zoom in past ${before}`).toBeGreaterThan(before + 0.1);
    await focus.click();
    const reset = await scene.evaluate(g => new DOMMatrix(getComputedStyle(g).transform).a);
    expect(Math.abs(reset - before)).toBeLessThan(0.02);
  }
});

test('Bubble aria-label names the active bubble set and skips rendering the hidden layout SVG', async ({ page, isMobile }) => {
  for (const [path, prefix] of [
    ['/', 'AI companies on '],
    ['/past/dotcom/', 'Dot-com companies on '],
    ['/past/housing/', 'Housing companies on '],
  ]) {
    await page.goto(path);
    const visibleSvg = page.locator(`[data-bubble="${isMobile ? 'phone' : 'desktop'}"]`);
    const hiddenSvg = page.locator(`[data-bubble="${isMobile ? 'desktop' : 'phone'}"]`);
    await expect(visibleSvg.locator('.bubble').first()).toBeVisible();
    await expect(visibleSvg).toHaveAttribute('aria-label', new RegExp(`^${prefix}`));
    await expect(hiddenSvg.locator('.bubble')).toHaveCount(0);
  }
});
