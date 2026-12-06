import { expect, test, type Page } from '@playwright/test';
import aiNews from '../data/news.json' with { type: 'json' };
import dotcomNews from '../data/past/dotcom/news.json' with { type: 'json' };
import housingNews from '../data/past/housing/news.json' with { type: 'json' };
import { inDateOrder } from '../src/lib/timeline.ts';
import type { Totals } from '../src/lib/vote.ts';

const totals: Totals = { total: 102, already: 16, never: 20, when: {
  '2027-01': 4, '2027-06': 8, '2028-04': 14, '2028-08': 30, '2029-01': 7, '2031-02': 3,
} };
const card = (page: Page) => page.locator('[data-block="vote"]:visible');
const voteHeader = (page: Page) => page.locator('.header-vote:visible');
const back = (page: Page) => page.getByRole('button', { name: /^← Back( to the story)?$/ });
const button = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true });
const storyEntry = (page: Page) => page.getByRole('button', { name: 'Your guess: will it pop? →', exact: true });
const itemEntry = (page: Page) => page.getByRole('button', { name: 'Guess →', exact: true });
const latest = <T extends { date: string; kind: string; id: string }>(items: T[]) =>
  inDateOrder(items.filter(item => item.kind === 'money')).at(-1)!;
const voterPattern = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

async function mockVotes(page: Page) {
  const requests: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/')) requests.push(`${request.method()} ${path}`);
  });
  await page.route('**/api/votes', route => route.fulfill({ json: totals }));
  await page.route('**/api/vote', route => route.fulfill({ json: totals }));
  return requests;
}

async function openFromStory(page: Page) {
  await page.goto('/?chapter=11');
  await storyEntry(page).click();
  await expect(card(page).getByRole('heading', { name: 'When will the AI bubble pop?' })).toBeVisible();
}

test('story vote is lazy, persists across reload, and can be changed', async ({ page }, { project }) => {
  const requests = await mockVotes(page);
  await page.goto('/');
  await expect(page.locator('[data-block="story"]:visible')).toBeVisible();
  await expect(storyEntry(page)).toBeHidden();
  expect(requests).toEqual([]);
  await page.goto('/?chapter=11');
  await expect(storyEntry(page)).toBeVisible();
  expect(requests).toEqual([]);
  await storyEntry(page).click();
  await expect(page).toHaveURL(/\?chapter=11$/);
  const cast = button(page, 'Cast my guess');
  await expect(cast).toBeDisabled();

  const shot = async (state: string) => {
    await expect(page.locator('[data-bubble]:visible')).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready.then(() => null));
    const overflow = await card(page).evaluate(el => Math.max(
      el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - innerWidth,
    ));
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `.worker/shots/vote-${project.name}-${state}.png` });
  };
  await shot('asking');
  await button(page, 'It will pop in…').click();
  const year = card(page).getByRole('group', { name: 'Year' }).getByRole('button', { name: '2028' });
  const month = card(page).getByRole('group', { name: 'Month' }).getByRole('button', { name: 'Aug' });
  await year.click();
  await expect(cast).toBeDisabled();
  await month.click();
  await expect(cast).toBeEnabled();
  await cast.scrollIntoViewIfNeeded();
  await shot('picker');
  const post = page.waitForRequest('**/api/vote');
  await cast.click();
  const body = (await post).postDataJSON();
  expect(body).toEqual({ choice: 'when', month: '2028-08', voter: expect.stringMatching(voterPattern) });
  await expect(card(page)).toContainText('Your guess: Aug 2028');
  await expect(card(page).getByRole('img', { name: /Middle guess.*16% already popped/ })).toBeVisible();
  await expect(card(page)).toContainText('102 people have guessed.');
  await expect(card(page)).not.toContainText('Every dot');
  expect(requests).toEqual(['GET /api/votes', 'POST /api/vote']);
  await shot('results');
  await back(page).click();
  await expect(storyEntry(page)).toBeVisible();
  await page.reload();
  await storyEntry(page).click();
  await expect(card(page)).toContainText('Your guess: Aug 2028');
  await expect(cast).toBeHidden();
  await button(page, 'Change').click();
  for (const pick of [button(page, 'It will pop in…'), year, month]) await expect(pick).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'It already popped').click();
  const changed = page.waitForRequest('**/api/vote');
  await cast.click();
  expect((await changed).postDataJSON()).toEqual({ choice: 'already', voter: body.voter });
  await expect(card(page)).toContainText('Your guess: It already popped');
});

test('POST errors leave the form and selection in place', async ({ page }) => {
  const error = 'Too many guesses from this network today.';
  await mockVotes(page);
  await page.route('**/api/vote', route => route.fulfill({ status: 500 }));
  await openFromStory(page);
  const choice = button(page, 'It already popped');
  const cast = button(page, 'Cast my guess');
  await choice.click();
  await cast.click();
  await expect(card(page).getByRole('alert')).toHaveText('Couldn’t save your guess. Try again.');
  await expect(cast).toBeEnabled();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('aibubble-pop-guess'))).toBeNull();
  await page.route('**/api/vote', route => route.fulfill({ status: 429, json: { error } }));
  await cast.click();
  await expect(card(page).getByRole('alert')).toHaveText(error);
});

test('saved guesses open on results even when totals are loading or unavailable', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aibubble-pop-guess', JSON.stringify({ choice: 'never' })));
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/votes', async route => {
    await hold;
    await route.fulfill({ status: 500 });
  });
  await openFromStory(page);
  await expect(card(page)).toContainText('Your guess: It won’t pop');
  await expect(card(page).getByRole('status')).toHaveText('Loading guesses…');
  release();
  await expect(card(page).getByRole('status')).toHaveText('Guesses can’t load right now.');
  await expect(card(page).getByRole('img')).toBeHidden();
});

test('only the newest item has an entry, and Back returns to it', async ({ page }) => {
  const requests = await mockVotes(page);
  const newest = latest(aiNews.items);
  await page.goto(`/?news=${newest.id}`);
  const item = page.locator('[data-block="item"]:visible');
  await expect(item.getByText('That’s today. Will it pop?')).toBeVisible();
  const url = page.url();
  const headline = await item.getByRole('heading').textContent();
  expect(requests).toEqual([]);
  await itemEntry(page).click();
  await back(page).click();
  await expect(page).toHaveURL(url);
  await expect(item.getByRole('heading')).toHaveText(headline!);
  await expect(itemEntry(page)).toBeFocused();
  await page.locator('[data-action="earlier"]:visible').first().click();
  await expect(item.getByRole('heading')).not.toHaveText(headline!);
  await expect(itemEntry(page)).toBeHidden();
});

for (const [path, items] of [['/past/dotcom/', dotcomNews.items], ['/past/housing/', housingNews.items]] as const) {
  test(`${path} has no in-story AI vote`, async ({ page }) => {
    for (const query of ['chapter=9', `news=${latest(items).id}`]) {
      await page.goto(`${path}?${query}`);
      await expect(page.locator('[data-block="vote"], [data-action="vote-open"]')).toHaveCount(0);
    }
  });
}


test('the header offers Vote on every page and the AI vote takes over the page', async ({ page }, { project }) => {
  await mockVotes(page);
  for (const path of ['/', '/past/dotcom/', '/past/housing/', '/compare/']) {
    await page.goto(path);
    await expect(voteHeader(page)).toHaveText('Vote →');
    const size = (await voteHeader(page).boundingBox())!;
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
    if (path === '/' || (path === '/compare/' && project.name === 'phone')) {
      if (path === '/') await expect(page.locator('[data-bubble] .bubble:visible').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => null));
      await page.screenshot({ path: `.worker/shots/vote-header-${path === '/' ? project.name : 'compare-phone'}.png` });
    }
    if (path !== '/') await expect(voteHeader(page)).toHaveAttribute('href', '/?vote');
    else {
      await voteHeader(page).click();
      await expect(card(page)).toBeVisible();
      await expect(page.locator('[data-bubble]:visible, .timeline:visible, .sheet:visible, .story-column:visible')).toHaveCount(0);
      if (project.name === 'desktop') {
        await expect(voteHeader(page)).toHaveCSS('text-decoration-thickness', '2px');
        expect((await card(page).boundingBox())!.width).toBeLessThanOrEqual(560);
      } else {
        await expect(voteHeader(page)).toHaveCount(0);
        await expect(page.locator('.vote-wordmark')).toBeVisible();
      }
      await page.screenshot({ path: `.worker/shots/vote-page-${project.name}.png` });
    }
  }
});

test('Back, Escape and browser Back restore the chapter and opening control', async ({ page }, { project }) => {
  await mockVotes(page);
  await page.goto('/?chapter=3');
  const chapter = page.locator('[data-bind="story-title"]:visible');
  const title = await chapter.textContent();
  if (project.name === 'phone') {
    const handle = page.locator('[data-sheet-handle]');
    await handle.click();
    await expect(handle).toHaveAttribute('aria-expanded', 'false');
  }
  const map = page.locator('[data-bubble]:visible');
  const zoom = page.locator('[data-zoom="fit"]:visible');
  await zoom.click();
  await expect(map).toHaveAttribute('data-zoomed', 'true');
  for (const close of [() => back(page).click(), () => page.keyboard.press('Escape'), () => page.goBack()]) {
    await voteHeader(page).click();
    await expect(card(page)).toBeVisible();
    await close();
    await expect(page).toHaveURL(/\?chapter=3$/);
    await expect(card(page)).toBeHidden();
    await expect(map).toHaveAttribute('data-zoomed', 'true');
    await expect(voteHeader(page)).toBeFocused();
    if (project.name === 'phone') {
      await expect(page.locator('[data-sheet-handle]')).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('.dock-title:visible')).toHaveText(title!);
    } else await expect(chapter).toHaveText(title!);
  }
});

test('Vote from Dot-com and direct /?vote open on AI and close to its first chapter', async ({ page }) => {
  await mockVotes(page);
  for (const fromDotcom of [true, false]) {
    if (fromDotcom) {
      await page.goto('/past/dotcom/');
      await voteHeader(page).click();
    } else await page.goto('/?vote');
    await expect(page).toHaveURL(/\/\?vote$/);
    await expect(card(page)).toBeVisible();
    if (fromDotcom) await back(page).click();
    else await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/\?chapter=1$/);
    await expect(card(page)).toBeHidden();
    await expect(voteHeader(page)).toBeFocused();
  }
});

test('reopening Vote retries loading totals after an earlier failure', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aibubble-pop-guess', JSON.stringify({ choice: 'never' })));
  let calls = 0;
  await page.route('**/api/votes', route => {
    calls += 1;
    if (calls === 1) return route.fulfill({ status: 500 });
    return route.fulfill({ json: totals });
  });
  await openFromStory(page);
  await expect(card(page).getByRole('status')).toHaveText('Guesses can’t load right now.');
  await back(page).click();
  await expect(card(page)).toBeHidden();
  await storyEntry(page).click();
  await expect(card(page)).toContainText('102 people have guessed.');
  await expect(card(page).getByRole('img', { name: /Middle guess/ })).toBeVisible();
  expect(calls).toBe(2);
});
