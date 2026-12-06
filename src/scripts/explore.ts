// Every bubble page shares one state for Explore and Story: the day and any selected news
// item, company or chapter.

import {
  companies,
  burst,
  datasetId,
  deals,
  news,
  LAST_DAY,
  pillClass,
  pillLabel,
  useDataset,
  valueOn,
  values,
  valuePointOn,
} from "../lib/data.ts";
import type { Company, NewsItem } from "../lib/data.ts";
import { arrowsForDate, bubblesForDate, defaultDate, formatValue, installLayouts, totalForDate } from "../lib/layout.ts";
import type { DayLayouts } from "../lib/layout.ts";
import workerUrl from "./layout.worker.ts?worker&url";
import { layoutCacheKey, layoutStore, loadLayouts } from "./layout-cache.ts";
import { bubbleAtPoint, renderBubble, stopBubble } from "../lib/bubble.ts";
import { clampPan, dayView, panView, peakDay, zoomBy } from "../lib/camera.ts";
import type { CameraView } from "../lib/camera.ts";
import type { Chapter } from "../lib/story.ts";
import { SHEET_TAP_PX, snapSheet } from "../lib/sheet.ts";
import type { SheetState } from "../lib/sheet.ts";
import { readVisit, restoreTabLinks, tabStorage, writeVisit } from "../lib/visit.ts";
import { guessLabel, layoutGuesses, readGuess, voteStorage, voterId, writeGuess } from "../lib/vote.ts";
import type { Guess, Totals } from "../lib/vote.ts";
import type { Visit } from "../lib/visit.ts";
import {
  dateAt,
  dayIndex,
  dayLabel,
  inDateOrder,
  FIRST_DAY,
  latestOnOrBefore,
  neighbour,
  pillKind,
  placeLabels,
  publisherName,
  snapToItemDateRange,
  type LabelRect,
  timelineEndDay,
  timelineScale,
  timelineStrip,
  timelineWindow,
  windowPercent,
  windowPlace,
  type TimelineWindow,
} from "../lib/timeline.ts";

// The page says which data set it shows; it is chosen before anything is read from the data.
const requested = document.body.dataset.dataset;
useDataset(requested === "dotcom" || requested === "housing" ? requested : "ai");
const isPast = datasetId !== "ai";
const peak = burst ? peakDay(FIRST_DAY, burst.date, totalForDate) : undefined;
let layoutsReady = false;
function computeLayouts(): Promise<DayLayouts> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl, { type: "module" });
    worker.onmessage = (event: MessageEvent<DayLayouts>) => {
      worker.terminate();
      resolve(event.data);
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error("Bubble layouts could not load. Reload the page to try again."));
    };
    worker.postMessage(datasetId);
  });
}

async function prepareLayouts(): Promise<void> {
  const install = (layouts: DayLayouts) => {
    installLayouts(datasetId, layouts);
    layoutsReady = true;
    render();
  };
  let key: string;
  try {
    key = await layoutCacheKey(datasetId, workerUrl, { companies, values, deals, news, last: LAST_DAY });
  } catch {
    // A browser without a working digest can still use the worker, without caching.
    install(await computeLayouts());
    return;
  }
  await loadLayouts(layoutStore, datasetId, key, computeLayouts, install);
}
const STORY_ENABLED = document.body.dataset.storyEnabled === "true";

// Explore walks money news from the set's first day on.
const ordered = inDateOrder(news.filter((item) => item.kind === "money" && item.date >= FIRST_DAY));
const byId = new Map(ordered.map((item) => [item.id, item]));
const dealById = new Map(deals.map((deal) => [deal.id, deal]));
const companyById = new Map(companies.map((company) => [company.id, company]));
const lastDate = defaultDate();
const openingItem: NewsItem | undefined = ordered[isPast ? 0 : ordered.length - 1];
// Story mode's chapters, written into the page while it was built so the browser never reads
// docs/story itself.
const chaptersData = document.querySelector<HTMLScriptElement>("[data-story-chapters]");
const chapters: Chapter[] = chaptersData?.textContent
  ? (JSON.parse(chaptersData.textContent) as Chapter[])
  : [];
const timelineEnd = timelineEndDay(LAST_DAY, chapters.map((c) => c.date));
const lastDay = dayIndex(timelineEnd);
// The timeline's day scale, built once from the days that carry a dot: busy months are wider.
const scale = timelineScale(timelineEnd, {
  red: ordered.filter((item) => item.key_date),
  blue: ordered.filter((item) => item.small_date),
});

// What the site says about each kind of value, in plain words, the first time it is shown.
const VALUE_NOTES: Record<Company["kind"], string> = {
  listed: "Market value: what all of the company's shares are worth.",
  private: "Value at its last funding round.",
  group: "Several smaller companies, added together.",
};

// The three things the page remembers: the day, the news item or company chosen for it, and the
// chapter being read. A chapter is a mode: while one is open the page is Story, not Explore.
let day = openingItem?.date ?? lastDate;
let itemId: string | null = openingItem?.id ?? null;
let companyId: string | null = null;
let chapterIndex: number | null = null;
// The last chapter read, or the first if none has opened yet.
let storyReturn = 0;
// Whether "All chapters" has the list of chapters open.
let storyListOpen = false;
let voteOpen = false;
let fitPlayers = false;
let manual = 1;
let changeFromPeak: string | undefined;
// The picture's pan, in the bubble's own units (the 0–100 viewBox).
let pan = { dx: 0, dy: 0 };
let beforeCompany: {
  itemId: string | null;
  chapterIndex: number | null;
  storyListOpen: boolean;
  fitPlayers: boolean;
  manual: number;
  pan: typeof pan;
} | null = null;
let timelineZoomed = true;
const fullTimeline: TimelineWindow = { start: 0, middle: 50, end: 100, ids: [] };
let visibleTimeline = fullTimeline;
let timelineTarget = fullTimeline;
let timelineFrame: number | null = null;
let timelineHandle = 50;
let glideHandleX: number | undefined;
let scrubPointer: number | null = null;
const timelineMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const desktopLayout = window.matchMedia("(min-width: 900px)");
const timeline = document.querySelector<HTMLElement>(".timeline")!;
const desktop = timeline.parentElement!;
const phoneSheet = document.querySelector<HTMLElement>("[data-sheet]")!;
const desktopSvg = desktop.querySelector<SVGSVGElement>('[data-bubble="desktop"]')!;
const phoneSvg = document.querySelector<SVGSVGElement>('[data-bubble="phone"]')!;
const activeSvg = () => (desktopLayout.matches ? desktopSvg : phoneSvg);
const timelineEarlier = timeline.querySelector<HTMLButtonElement>("[data-timeline-earlier]")!;
const timelineNext = timeline.querySelector<HTMLButtonElement>("[data-timeline-next]")!;
let phoneEvents: ReturnType<typeof createPhoneEvents> | undefined;

// The phone timeline is the last thing in the sheet, so the report link sits above it, inside
// the content that scrolls.
function mountTimeline(): void {
  (desktopLayout.matches ? desktop : phoneSheet).append(timeline);
  if (desktopLayout.matches) {
    stopBubble(phoneSvg);
    phoneEvents?.panel.remove();
    if (phoneEvents) updateTimeline(true);
    else drawTimeline();
  } else {
    stopBubble(desktopSvg);
    timeline.prepend((phoneEvents ??= createPhoneEvents()).panel);
    updateTimeline(true);
  }
  if (layoutsReady) drawBubble(true);
}

const timelineEvents = ordered;
const strip = timelineStrip(FIRST_DAY, timelineEnd);
const chapterEvents = chapters.map((chapter) => ({ ...chapter, id: String(chapter.number) }));

function createPhoneEvents() {
  const panel = document.createElement("div");
  panel.className = "phone-timeline-events";
  const progress = document.createElement("progress");
  progress.className = "phone-timeline-progress";
  progress.max = 100;
  progress.setAttribute("aria-label", "Position in the whole timeline");
  const row = document.createElement("div");
  row.className = "phone-timeline-cards";
  row.setAttribute("role", "group");
  panel.append(progress, row);
  return { panel, progress, row, cards: new Map<string, HTMLButtonElement>(), current: "", story: false };
}

function drawPhoneEvents(anchor: string, immediate: boolean): void {
  if (!phoneEvents) return;
  const { progress, row, cards } = phoneEvents;
  const story = chapterIndex !== null;
  const events = story ? chapterEvents : timelineEvents;
  const current = chapterIndex === null ? anchor : String(chapters[chapterIndex].number);
  const modeChanged = phoneEvents.story !== story;
  const selectionChanged = modeChanged || current !== phoneEvents.current;
  if (modeChanged) {
    row.replaceChildren();
    cards.clear();
  }
  row.setAttribute("aria-label", story ? "Chapters" : "News events");
  phoneEvents.story = story;
  phoneEvents.current = current;
  progress.value = strip.percentOf(day);
  progress.setAttribute("aria-valuetext", dayLabel(day));

  // Use the rail's seven-item window, based on chapters in Story rather than news.
  const shown = timelineZoomed ? new Set(timelineWindow(events, current, scale).ids) : null;
  for (const item of events) {
    let card = cards.get(item.id);
    if (!card) {
      card = document.createElement("button");
      card.type = "button";
      card.className = "phone-timeline-card";
      const date = document.createElement("time");
      date.dateTime = item.date;
      date.textContent = dayLabel(item.date);
      card.append(date);
      if ("number" in item) {
        card.dataset.chapter = String(item.number);
        card.setAttribute("aria-label", `Chapter ${item.number}: ${dayLabel(item.date)}, ${item.title}`);
      } else {
        card.dataset.news = item.id;
        card.toggleAttribute("data-key-date", !!item.key_date);
        card.setAttribute("aria-label", `${dayLabel(item.date)}, ${item.title}`);
      }
      cards.set(item.id, card);
      row.append(card);
    }
    card.hidden = shown !== null && !shown.has(item.id);
    if (item.id === current) card.setAttribute("aria-current", "true");
    else card.removeAttribute("aria-current");
  }
  const selected = cards.get(current);
  if (selected && (selectionChanged || immediate)) {
    // Scroll the cards without moving the sheet or the chapter text.
    const area = row.getBoundingClientRect();
    const card = selected.getBoundingClientRect();
    row.scrollTo({
      left: row.scrollLeft + card.left + card.width / 2 - (area.left + area.width / 2),
      behavior: immediate || modeChanged || timelineMotion.matches ? "instant" : "smooth",
    });
  }
}

const stripDots = document.querySelector<HTMLElement>("[data-strip-dots]");
for (const item of timelineEvents) {
  const dot = document.createElement("span");
  dot.style.left = `${strip.percentOf(item.date)}%`;
  stripDots?.append(dot);
}

function timelineHandleAt(window: TimelineWindow): number {
  return Math.max(0, Math.min(100, windowPercent(scale.percentOf(day), window)));
}

function drawTimeline(): void {
  const inner = document.querySelector<HTMLElement>("[data-timeline]");
  if (!inner?.clientWidth) return;
  const firstShown = scale.dateOf(visibleTimeline.start);
  const lastShown = scale.dateOf(visibleTimeline.end);
  const summary = document.querySelector<HTMLElement>("[data-timeline-summary]");
  if (summary) summary.textContent = `${dayLabel(firstShown)} → ${dayLabel(lastShown)}`;
  const bracket = timelineZoomed ? strip.bracket(firstShown, lastShown) : { left: 0, width: 100 };
  const bracketElement = document.querySelector<HTMLElement>("[data-strip-bracket]");
  if (bracketElement) {
    bracketElement.style.left = `${bracket.left}%`;
    bracketElement.style.width = `${bracket.width}%`;
  }
  const stripCurrent = document.querySelector<HTMLElement>("[data-strip-current]");
  if (stripCurrent) stripCurrent.style.left = `${strip.percentOf(day)}%`;
  const stripSlider = document.querySelector<HTMLInputElement>("[data-strip-slider]");
  if (stripSlider) {
    stripSlider.value = String(Math.round(strip.percentOf(day) * 100));
    stripSlider.setAttribute("aria-valuetext", dayLabel(day));
  }
  drawTimelineDots(inner, visibleTimeline);
  let current = timelineHandle;
  if (glideHandleX !== undefined) {
    const { left, width } = inner.getBoundingClientRect();
    current = timelineHandle = (glideHandleX - left) / width * 100;
  } else if (scrubPointer === null) {
    current = paintedHandleAt(inner, current);
  }
  inner.style.setProperty("--timeline-current", `${current}%`);
  const marker = inner.querySelector<HTMLElement>("[data-timeline-current]");
  if (marker) {
    marker.style.left = `${current}%`;
    const flag = marker.querySelector<HTMLElement>("[data-current-flag]");
    if (flag) {
      flag.textContent = `You are here · ${dayLabel(day)}`;
      const x = inner.clientWidth * current / 100;
      flag.style.left = `${Math.max(-x, Math.min(-flag.offsetWidth / 2, inner.clientWidth - x - flag.offsetWidth))}px`;
    }
  }
  for (const slider of inner.querySelectorAll<HTMLInputElement>("[data-slider]")) {
    slider.value = String(Math.round(current * 100));
    slider.setAttribute("aria-valuetext", dayLabel(day));
  }
  placeTimelineLabels();
}

function drawTimelineDots(inner: HTMLElement, window: TimelineWindow): void {
  const ids = new Set(timelineTarget.ids);
  for (const element of inner.querySelectorAll<HTMLElement>("[data-timeline-date]")) {
    const percent = windowPercent(scale.percentOf(element.dataset.timelineDate!), window);
    const id = element.dataset.timelineId ?? element.dataset.news;
    // The whole line must still offer its first and last items, even in sets where
    // an end item does not have a key or small date flag.
    if (id && (id === timelineEvents[0]?.id || id === timelineEvents[timelineEvents.length - 1]?.id)) {
      delete element.dataset.zoomOnly;
    }
    element.dataset.outside = String(percent < 0 || percent > 100 || (timelineZoomed && !!id && !ids.has(id)));
    element.style.left = `${percent}%`;
  }
  placeTimelineDots(inner);
}

function paintedHandleAt(inner: HTMLElement, current: number): number {
  if (desktopLayout.matches) return current;
  const selected = inner.querySelector<HTMLElement>(".timeline-dot.is-current");
  if (!selected?.offsetHeight) return current;
  // The handle follows the painted dot even when nearby dates have been fanned out.
  const center = timelineDotX(selected);
  const dateX = parseFloat(selected.style.left) * inner.clientWidth / 100;
  const distance = Math.abs(current * inner.clientWidth / 100 - dateX);
  return current + (center - dateX) * Math.max(0, 1 - distance / 22) * 100 / inner.clientWidth;
}

function updateTimeline(immediate = false, chapterStep = false): void {
  document.body.dataset.timelineZoomed = String(timelineZoomed);
  const anchor = (itemId === null ? null : byId.get(itemId)) ?? latestOnOrBefore(ordered, day);
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-action="timeline-zoom"]')) {
    button.setAttribute("aria-pressed", String(timelineZoomed));
    const label = timelineZoomed ? "Whole timeline" : "Zoom in";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.querySelector("path")?.setAttribute("d", timelineZoomed
      ? "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"
      : "M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5");
  }
  const id = anchor?.id ?? timelineEvents[0]?.id ?? "";
  if (!desktopLayout.matches) {
    if (timelineFrame !== null) cancelAnimationFrame(timelineFrame);
    timelineFrame = null;
    drawPhoneEvents(id, immediate);
  } else {
    glideTimeline(id, immediate, chapterStep);
  }
}

let timelineDrawn = false;
let timelineTargetHandle = 50;
let timelineTargetItem: string | null = null;

function glideTimeline(anchor: string, immediate: boolean, chapterStep: boolean): void {
  const last = timelineEvents[timelineEvents.length - 1];
  // Share the final window across the last step so the handle travels to the final dot
  // instead of recentering the rail on both items.
  const windowAnchor = last && anchor === timelineEvents[timelineEvents.length - 2]?.id ? last.id : anchor;
  const target = scrubPointer !== null ? timelineTarget
    : timelineZoomed ? timelineWindow(timelineEvents, windowAnchor, scale) : fullTimeline;
  const endHandle = timelineHandleAt(target);
  const sameWindow = JSON.stringify(target) === JSON.stringify(timelineTarget);
  const phoneExplore = !desktopLayout.matches && chapterIndex === null;
  const sameItem = !phoneExplore || itemId === timelineTargetItem;
  if (sameWindow && sameItem && endHandle === timelineTargetHandle && timelineFrame !== null &&
    !immediate && !timelineMotion.matches) return;
  timelineTarget = target;
  timelineTargetHandle = endHandle;
  timelineTargetItem = itemId;
  if (timelineFrame !== null) cancelAnimationFrame(timelineFrame);
  glideHandleX = undefined;
  if (timelineMotion.matches || immediate || !timelineDrawn || scrubPointer !== null ||
    (!chapterStep && sameWindow && sameItem && timelineHandle === endHandle)) {
    timelineDrawn = true;
    timelineFrame = null;
    visibleTimeline = target;
    timelineHandle = endHandle;
    drawTimeline();
    return;
  }
  const from = visibleTimeline;
  const handleOffset = timelineHandle - timelineHandleAt(from);
  const inner = chapterStep || phoneExplore ? timeline.querySelector<HTMLElement>("[data-timeline]") : null;
  const marker = inner?.querySelector<HTMLElement>("[data-timeline-current]");
  let handlePath: { start: number; end: number } | undefined;
  if (inner?.clientWidth && marker) {
    // Ease between painted endpoints; following the selected dot mid-glide can backtrack.
    const { left, width } = inner.getBoundingClientRect();
    const start = marker.getBoundingClientRect().x;
    // On the phone, measure the fanned-out dots at the end before putting the old window back.
    if (!desktopLayout.matches) drawTimelineDots(inner, target);
    const end = left + width * paintedHandleAt(inner, endHandle) / 100;
    if (!desktopLayout.matches) drawTimelineDots(inner, from);
    handlePath = { start, end };
    glideHandleX = start;
  }
  const start = performance.now();
  function glide(now: number): void {
    const elapsed = phoneExplore ? Math.max(0, now - start) : now - start;
    const t = Math.min(1, elapsed / (sameWindow ? 300 : 900));
    const eased = t * t * (3 - 2 * t);
    visibleTimeline = t === 1 ? target : {
      start: from.start + (target.start - from.start) * eased,
      middle: from.middle + (target.middle - from.middle) * eased,
      end: from.end + (target.end - from.end) * eased,
      ids: target.ids,
    };
    if (handlePath && t < 1) {
      glideHandleX = handlePath.start + (handlePath.end - handlePath.start) * eased;
    } else {
      glideHandleX = undefined;
      // Follow the changing scale during zoom, and ease from the old handle on a news step.
      const position = timelineHandleAt(visibleTimeline);
      timelineHandle = t === 1 ? endHandle
        : Math.max(0, Math.min(100, position + handleOffset * (1 - eased)));
    }
    drawTimeline();
    timelineFrame = t < 1 ? requestAnimationFrame(glide) : null;
  }
  timelineFrame = requestAnimationFrame(glide);
}

timelineMotion.addEventListener("change", () => {
  if (!timelineMotion.matches) return;
  if (timelineFrame !== null) cancelAnimationFrame(timelineFrame);
  timelineFrame = null;
  glideHandleX = undefined;
  visibleTimeline = timelineTarget;
  timelineHandle = timelineTargetHandle;
  drawTimeline();
});

function setText(name: string, text: string): void {
  for (const element of document.querySelectorAll<HTMLElement>(`[data-bind="${name}"]`)) {
    element.textContent = text;
  }
}

// The label for a news item shows its day and title.
function ariaFor(itemTitle: string, date: string): string {
  return `${dayLabel(date)}, ${itemTitle}`;
}

// The companies on the company's money lines that day: the ones the camera frames with it.
function partnersOf(id: string, date: string): string[] {
  const out: string[] = [];
  for (const arrow of arrowsForDate(date)) {
    const other = arrow.from === id ? arrow.to : arrow.to === id ? arrow.from : null;
    if (other === null || out.includes(other)) continue;
    out.push(other);
  }
  return out;
}

function isCompanyShown(id: string, date: string): boolean {
  if (!layoutsReady) {
    const company = companyById.get(id);
    return !!company && company.first_mention <= date && (!company.ended || date <= company.ended)
      && valueOn(values, id, date) !== null;
  }
  return bubblesForDate(date).some((bubble) => bubble.id === id);
}

// The companies that the focus button can frame on this day.
function playersNow(): string[] {
  const chapter = chapterIndex === null ? null : (chapters[chapterIndex] ?? null);
  // Skip chapter players missing from this set.
  if (chapter !== null) return chapter.players.filter((id) => companyById.has(id));
  const item = itemId === null ? null : (byId.get(itemId) ?? null);
  if (item !== null) return item.players;
  return companyId !== null ? [companyId, ...partnersOf(companyId, day)] : [];
}

function hasPlayers(): boolean {
  return playersNow().some((id) => isCompanyShown(id, day));
}

function resetZoom(focus = false): void {
  fitPlayers = focus && hasPlayers();
  manual = 1;
  pan = { dx: 0, dy: 0 };
}

function cameraView(scale: number, players = fitPlayers ? playersNow() : []): CameraView {
  return dayView(bubblesForDate(day), players, scale, day, burst?.date,
    peak ? bubblesForDate(peak.date) : undefined);
}

// The company's news rows, newest first, are rebuilt only when the company or the day changes,
// so dragging the slider keeps the list where the reader left it.
let rowsKey = "";

function renderCompany(company: Company): void {
  setText("company-name", company.name);
  const value = valueOn(values, company.id, day);
  setText("company-value", value === null ? "" : formatValue(value));
  setText("company-note", VALUE_NOTES[company.kind]);

  // The sourced point the value shown is drawn from.
  const point = valuePointOn(values, company.id, day);
  for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-bind="company-source"]')) {
    link.hidden = point === null;
    if (point === null) continue;
    const publisher = publisherName(point.source);
    link.href = point.source;
    link.textContent = `Last sourced value: ${formatValue(point.value_usd_bn)} · ${publisher} · ${dayLabel(point.date)} ↗`;
    link.setAttribute("aria-label", `Source: ${publisher}, opens in a new tab`);
  }

  const key = `${company.id}|${day}`;
  if (key === rowsKey) return;
  rowsKey = key;
  const own = ordered.filter((one) => one.date <= day && one.players.includes(company.id)).reverse();
  for (const list of document.querySelectorAll<HTMLUListElement>('[data-bind="company-news"]')) {
    list.textContent = "";
    for (const one of own) {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "company-news-row";
      button.dataset.news = one.id;
      button.setAttribute("aria-label", ariaFor(one.title, one.date));
      const title = document.createElement("span");
      title.className = "company-news-title";
      title.textContent = one.title;
      button.append(title);
      row.appendChild(button);
      list.appendChild(row);
    }
  }
  for (const empty of document.querySelectorAll<HTMLElement>('[data-bind="company-news-empty"]')) {
    empty.hidden = own.length > 0;
  }
}

function render(soon = false, chapterStep = false): void {
  // A company the chosen day does not show goes back to the quiet day.
  if (companyId !== null && !isCompanyShown(companyId, day)) {
    companyId = null;
    resetZoom();
  }
  if (companyId === null) beforeCompany = null;
  const storyAt = chapterIndex;
  const storyChapter = storyAt === null ? null : (chapters[storyAt] ?? null);
  if (storyAt !== null && storyChapter === null) chapterIndex = null;
  const item = itemId === null ? null : (byId.get(itemId) ?? null);
  const company = companyId === null ? null : (companyById.get(companyId) ?? null);
  // In the quieter state the column follows the latest item on or before the chosen day.
  const anchor = item ?? latestOnOrBefore(ordered, day);
  const count = ordered.length;

  // Which of the states the card is in. A day before every item has no latest item to offer.
  const state = storyChapter !== null
      ? storyListOpen
        ? "story-list"
        : "story"
      : company !== null
        ? "company"
        : item !== null
          ? "item"
          : anchor !== null
            ? "quiet"
            : "none";
  for (const block of document.querySelectorAll<HTMLElement>('[data-block]:not([data-block="vote"])')) {
    block.hidden = block.dataset.block !== state;
  }

  for (const entry of document.querySelectorAll<HTMLElement>("[data-vote-latest]")) {
    entry.hidden = item === null || item.id !== ordered.at(-1)?.id;
  }

  // Story shows chapter dates and hides Explore's news dates and kicker.
  const inStory = storyChapter !== null;
  const atLastChapter = storyAt === chapters.length - 1;
  const nextChapterLabel = atLastChapter ? "Explore any day" : "Next chapter";
  document.body.dataset.mode = inStory ? "story" : "explore";
  timelineEarlier.dataset.action = inStory ? "chapter-earlier" : "earlier";
  timelineNext.dataset.action = inStory ? "chapter-next" : "later";
  timelineEarlier.title = inStory ? "Earlier chapter" : "Earlier";
  timelineNext.title = inStory ? nextChapterLabel : "Later";
  timelineEarlier.setAttribute("aria-label", timelineEarlier.title);
  timelineNext.setAttribute("aria-label", timelineNext.title);
  for (const sheet of document.querySelectorAll<HTMLElement>("[data-sheet]")) {
    sheet.setAttribute("aria-label", storyChapter !== null ? "Chapter" : "News item");
  }

  if (storyChapter && storyAt !== null) {
    const number = storyAt + 1;
    setText("story-kicker", `Chapter ${number}`);
    setText("story-title", storyChapter.title);
    // The docked sheet's one line: the chapter being read.
    setText("dock-title", storyChapter.title);
    // Every paragraph, word for word, in a plain text block rather than markup.
    for (const text of document.querySelectorAll<HTMLElement>('[data-bind="story-text"]')) {
      text.textContent = "";
      for (const paragraph of storyChapter.paragraphs) {
        const element = document.createElement("p");
        element.textContent = paragraph;
        text.appendChild(element);
      }
    }
    renderStorySources(storyChapter.sources);
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-action="chapter-earlier"]')) {
      button.disabled = storyAt === 0;
    }
    timelineNext.disabled = false;
    const storyNext = desktop.querySelector<HTMLButtonElement>("[data-story-next]");
    const voteEntry = !isPast && atLastChapter;
    if (storyNext) {
      storyNext.dataset.action = voteEntry ? "vote-open" : "chapter-next";
      storyNext.textContent = voteEntry ? "Your guess: will it pop? →"
        : atLastChapter ? nextChapterLabel : `${nextChapterLabel} →`;
    }
    const phoneEntry = phoneSheet.querySelector<HTMLButtonElement>("[data-vote-story-phone]");
    if (phoneEntry) phoneEntry.hidden = !voteEntry;
    for (const button of document.querySelectorAll<HTMLElement>('[data-action="story-open"]')) {
      button.setAttribute("aria-expanded", String(storyListOpen));
    }
    // The chapter's dot on the timeline and its row in the list are the current ones.
    for (const marker of document.querySelectorAll<HTMLElement>("[data-chapter]")) {
      const current = Number(marker.dataset.chapter) === number;
      if (marker.classList.contains("chapter-row")) {
        if (current) marker.setAttribute("aria-current", "true");
        else marker.removeAttribute("aria-current");
      } else {
        marker.classList.toggle("is-current", current);
      }
    }
  } else if (item) {
    setText("title", item.title);
    // The docked sheet's one line: the news title, ellipsed to the width it has.
    setText("dock-title", item.title);
    setText("summary", item.summary);
    const kind = pillKind(item, deals);
    for (const pill of document.querySelectorAll<HTMLElement>('[data-bind="pill"]')) {
      pill.className = `pill pill-${pillClass(kind)}`;
    }
    setText("pill-label", pillLabel(kind));
    for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-bind="source"]')) {
      const publisher = publisherName(item.source);
      link.href = item.source;
      link.textContent = `${publisher} · ${dayLabel(item.date)} ↗`;
      link.setAttribute("aria-label", `Source: ${publisher}, opens in a new tab`);
    }
  } else if (company) {
    renderCompany(company);
    setText("dock-title", company.name);
  } else {
    setText("latest-title", anchor ? anchor.title : "");
    setText("dock-title", anchor ? anchor.title : "");
  }

  const total = totalForDate(day);
  const lossPercent = peak && peak.total > 0 ? Math.round((1 - total / peak.total) * 100) : 0;
  changeFromPeak = peak && burst && day >= burst.date
    ? `${lossPercent >= 0 ? "−" : "+"}${Math.abs(lossPercent)}%`
    : undefined;
  setText(
    "companies",
    peak && changeFromPeak !== undefined
      ? `Peak ${formatValue(peak.total)} · now ${formatValue(total)} (${changeFromPeak})`
      : `Combined value of the companies shown: ${formatValue(total)}`,
  );

  for (const marker of document.querySelectorAll<HTMLElement>("[data-news]")) {
    marker.classList.toggle("is-current", item !== null && marker.dataset.news === item.id);
  }
  updateTimeline(false, chapterStep);

  // Earlier and Later walk every news item in date order and stop at the ends.
  const at = anchor ? ordered.findIndex((one) => one.id === anchor.id) : -1;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-action="earlier"]')) {
    button.disabled = at <= 0;
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-action="later"]')) {
    button.disabled = at < 0 || at >= count - 1;
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-action="timeline-start"]')) {
    button.disabled = storyAt !== null ? storyAt === 0 : at === 0;
  }

  fitDesktopStoryTitle();
  drawBubble(false);
  if (soon) writeAddressSoon();
  else writeAddress();
}

function fitDesktopStoryTitle(): void {
  const card = desktop.querySelector<HTMLElement>('[data-block="story"]');
  if (!card || card.hidden) return;
  const title = card.querySelector<HTMLElement>('[data-bind="story-title"]')!;
  title.style.removeProperty("--story-title-size");
  if (!window.matchMedia("(min-width: 1048px)").matches) return;

  // Use the laid-out page, including wrapped sources, rather than a sum of fractional box heights.
  const pageFits = () => document.documentElement.scrollHeight <= window.innerHeight;
  if (pageFits()) return;

  // Keep the largest whole-pixel size that fits, without clipping long chapters at the floor.
  let min = 44;
  let max = Math.floor(parseFloat(getComputedStyle(title).fontSize));
  while (min < max) {
    const size = Math.ceil((min + max) / 2);
    title.style.setProperty("--story-title-size", `${size}px`);
    if (pageFits()) min = size;
    else max = size - 1;
  }
  title.style.setProperty("--story-title-size", `${min}px`);
}

function renderStorySources(sources: readonly string[]): void {
  const urls = sources.flatMap((source) => {
    try {
      const url = new URL(source);
      return url.protocol === "https:" || url.protocol === "http:" ? [url] : [];
    } catch {
      return [];
    }
  });
  const names = urls.map((url) => publisherName(url.href));
  const totals = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const name of names) totals.set(name, (totals.get(name) ?? 0) + 1);
  const labels = names.map((name) => {
    if (totals.get(name) === 1) return name;
    const number = (seen.get(name) ?? 0) + 1;
    seen.set(name, number);
    return `${name} ${number}`;
  });
  for (const line of document.querySelectorAll<HTMLElement>("[data-story-sources]")) {
    line.hidden = urls.length === 0;
    line.replaceChildren();
    if (line.hidden) continue;
    const label = document.createElement("span");
    label.className = "story-sources-label";
    label.textContent = "Sources";
    line.append(label);
    urls.forEach((url, index) => {
      const name = labels[index];
      const link = document.createElement("a");
      link.className = "source";
      link.href = url.href;
      link.target = "_blank";
      link.rel = "noopener";
      link.setAttribute("aria-label", `Source: ${name}, opens in a new tab`);
      link.textContent = `${name} ↗`;
      if (index > 0) line.append(" · ");
      line.append(link);
    });
  }
}

// Gesture frames update only the camera, not the news panel, timeline or address.
function drawBubble(immediate: boolean): void {
  const zoomActive = fitPlayers || manual !== 1;
  const zoomLabel = zoomActive ? "Show the whole bubble" : hasPlayers() ? "Focus on the players" : "Zoom in";
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-zoom="fit"]')) {
    button.setAttribute("aria-pressed", String(zoomActive));
    button.setAttribute("aria-label", zoomLabel);
    button.querySelector("path")?.setAttribute("d", zoomActive
      ? "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"
      : "M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5");
  }

  if (!layoutsReady) return;
  const players = fitPlayers ? playersNow() : [];
  const chapter = chapterIndex === null ? undefined : chapters[chapterIndex];
  // A link the set's data does not have yet is skipped. With no links left the player rule
  // stays; otherwise the links replace it, even if none of them has happened by the chapter's day.
  const links = chapter ? chapter.links.flatMap((id) => dealById.get(id) ?? []) : [];
  const strongArrows = chapter && links.length > 0
    ? new Set(links.filter((deal) => deal.date <= chapter.date).map((deal) => `${deal.from}|${deal.to}|${deal.kind}`))
    : undefined;
  const zoomedIn = zoomActive && cameraView(manual, players).z > 1;
  const svg = activeSvg();
  svg.dataset.zoomed = String(zoomedIn);
  renderBubble(svg, day, {
    players: chapter ? playersNow() : players,
    cameraPlayers: players,
    focus: companyId ?? undefined,
    strongArrows,
    manual,
    burstDate: burst?.date,
    peak,
    changeFromPeak,
    immediate,
    pan: zoomedIn ? pan : { dx: 0, dy: 0 },
  });
  const label = svg.getAttribute("aria-label") ?? "";
  svg.setAttribute("aria-label", `${label} Use + and − to zoom.${zoomedIn ? " Use the arrow keys to move the view." : ""}`);
}

// The address keeps working for ?chapter=<number>, ?date=YYYY-MM-DD, ?news=<news id> and
// ?company=<company id>, so a view can be linked. While the slider is dragged it is written once
// the reader pauses, which keeps phone browsers happy.
let addressTimer: ReturnType<typeof setTimeout> | null = null;

// The address that shows the page's state, used for the browser's address and for the tab's
// saved place.
function stateAddress(): string {
  if (chapterIndex !== null) return `${window.location.pathname}?chapter=${chapterIndex + 1}`;
  const params = new URLSearchParams({ date: day });
  if (itemId !== null) params.set("news", itemId);
  else if (companyId !== null) params.set("company", companyId);
  return `${window.location.pathname}?${params.toString()}`;
}

function writeAddress(): void {
  if (addressTimer !== null) {
    clearTimeout(addressTimer);
    addressTimer = null;
  }
  if (voteOpen) return;
  history.replaceState(null, "", stateAddress());
  saveVisit();
}

function writeAddressSoon(): void {
  if (addressTimer !== null) clearTimeout(addressTimer);
  addressTimer = setTimeout(writeAddress, 200);
}

// Only Compare's tab link can carry a saved address. Bubble tabs open chapter 1.
const visitStorage = tabStorage();
const compareLinks = document.querySelectorAll<HTMLAnchorElement>('.site-nav a[href="/compare/"], .phone-pages a[href="/compare/"]');

// The page's saved place, written only when it changes.
let savedState = "";

function saveVisit(): void {
  const visit: Visit = { address: stateAddress(), zoom: fitPlayers || manual !== 1 ? "focused" : "whole" };
  const value = JSON.stringify(visit);
  if (value === savedState) return;
  savedState = value;
  writeVisit(visit, visitStorage);
  restoreTabLinks(compareLinks, visitStorage);
}

// A chapter the reader can see: focus it, skipping the copy the other layout keeps hidden.
function focusVisible(selector: string): void {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    if (element.offsetParent === null) continue;
    element.focus();
    return;
  }
}

const votePage = document.querySelector<HTMLElement>(".vote-page");
const voteCard = votePage?.querySelector<HTMLElement>('[data-block="vote"]');
const voteBody = votePage?.querySelector<HTMLElement>(".vote-body");
let voteScroll = 0;
let returningFromVote = false;
let voteOrigin: HTMLElement | null = null;
let savedGuess: Guess | null = null;
let voteChoice: Guess["choice"] | undefined;
let voteYear: string | undefined;
let voteMonth: string | undefined;
let voteResults = false;
let voteTotals: Totals | null = null;
let voteLoad: "idle" | "loading" | "failed" = "idle";
let voteSaving = false;
let voteError = "";

function draftGuess(): Guess | null {
  if (voteChoice === "already" || voteChoice === "never") return { choice: voteChoice };
  return voteChoice === "when" && voteYear && voteMonth ? { choice: "when", month: `${voteYear}-${voteMonth}` } : null;
}

function drawVoteChart(svg: SVGElement, layout: ReturnType<typeof layoutGuesses>, shares: string[]): void {
  const { dots, alreadyR, neverR, median, you, ticks } = layout;
  svg.replaceChildren();
  svg.setAttribute("aria-label", `${median ? `Middle guess: ${median.label}.` : "No middle guess yet."} ${shares[0]} already popped, ${shares[1]} will pop later, ${shares[2]} won’t pop.`);
  const ink = "var(--ink)", muted = "var(--ink-2)", red = "var(--key-date)", blue = "var(--accent)";
  const add = (tag: string, attrs: Record<string, string | number>, text?: string) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    if (text) node.textContent = text;
    svg.append(node);
  };
  const label = (x: number, y: number, text: string, fill = muted, size = 11, weight = 400) =>
    add("text", { x, y, fill, "text-anchor": "middle", "font-size": size, "font-weight": weight }, text);
  add("line", { x1: 0, x2: 400, y1: 132, y2: 132, stroke: ink, "stroke-width": 1.5 });
  add("line", { x1: 44, x2: 44, y1: 40, y2: 140, stroke: ink, "stroke-dasharray": "3 3" });
  label(44, 34, "Today");
  add("circle", { cx: 20, cy: 132 - alreadyR, r: alreadyR, fill: red, "fill-opacity": 0.14, stroke: red, "stroke-width": 1.5 });
  add("circle", { cx: 378, cy: 132 - neverR, r: neverR, fill: muted, "fill-opacity": 0.12, stroke: muted, "stroke-width": 1.5, "stroke-dasharray": "3 2" });
  for (const { x, y } of dots) add("circle", { cx: x, cy: y, r: 2.6, fill: blue, "fill-opacity": 0.75 });
  if (median) {
    add("line", { x1: median.x, x2: median.x, y1: 52, y2: 132, stroke: red, "stroke-width": 1.5 });
    label(Math.max(89, Math.min(311, median.x)), 46, `Middle guess · ${median.label}`, red, 12, 600);
  }
  if (you) {
    add("circle", { cx: you.x, cy: you.y, r: 6, fill: "none", stroke: ink, "stroke-width": 1.5 });
    const nearMedian = median && Math.abs(you.x - Math.max(89, Math.min(311, median.x))) < 100;
    const y = nearMedian && you.y < 67 ? Math.min(24, you.y - 10) : you.y - 10;
    add("text", { x: you.x, y, fill: ink, stroke: "var(--paper)", "stroke-width": 3,
      "paint-order": "stroke", "text-anchor": "middle", "font-size": 11, "font-weight": 600 }, "You");
  }
  for (const tick of ticks) label(tick.x, 150, tick.label);
  label(20, 164, "Popped");
  label(378, 164, "Never");
}

function renderVote(): void {
  const totals = voteTotals;
  const layout = voteResults && totals ? layoutGuesses(totals, savedGuess) : null;
  const shares = totals ? [totals.already, totals.total - totals.already - totals.never, totals.never]
    .map(count => `${totals.total ? Math.round(count / totals.total * 100) : 0}%`) : [];
  if (voteCard) {
    const card = voteCard;
    const element = (name: string) => card.querySelector<HTMLElement>(`[data-vote-${name}]`)!;
    element("form").hidden = voteResults;
    element("results").hidden = !voteResults;
    element("picker").hidden = voteChoice !== "when";
    element("error").hidden = !voteError;
    element("error").textContent = voteError;
    element("footer").hidden = !totals;
    element("total").textContent = totals
      ? `${totals.total.toLocaleString("en-US")} ${totals.total === 1 ? "person has" : "people have"} guessed.`
      : "";
    card.querySelector<HTMLButtonElement>('[data-action="vote-cast"]')!.disabled = voteSaving || !draftGuess();
    for (const button of card.querySelectorAll<HTMLButtonElement>('[data-action="vote-pick"]')) {
      const { voteChoice: choice, voteYear: year, voteMonth: month } = button.dataset;
      button.setAttribute("aria-pressed", String(choice ? choice === voteChoice : year ? year === voteYear : month === voteMonth));
      button.disabled = voteSaving;
    }
    if (!voteResults || !savedGuess) return;
    element("label").textContent = guessLabel(savedGuess);
    const chart = card.querySelector<SVGElement>("[data-vote-chart]")!;
    chart.toggleAttribute("hidden", !totals);
    element("tallies").hidden = !totals;
    element("chart-note").textContent = layout
      ? ""
      : voteLoad === "failed" ? "Guesses can’t load right now." : "Loading guesses…";
    if (layout) {
      drawVoteChart(chart, layout, shares);
      card.querySelectorAll("[data-vote-share]").forEach((share, i) => { share.textContent = shares[i]; });
    }
  }
}

async function loadVoteTotals(): Promise<void> {
  voteLoad = "loading";
  try {
    const response = await fetch("/api/votes");
    if (!response.ok) throw new Error();
    // A POST response is fresher than a GET that was already in flight.
    const totals = await response.json() as Totals;
    voteTotals ??= totals;
    voteLoad = "idle";
  } catch {
    voteLoad = "failed";
  }
  renderVote();
}

async function castVote(): Promise<void> {
  const guess = draftGuess();
  if (!guess || voteSaving) return;
  voteSaving = true;
  voteError = "";
  renderVote();
  const storage = voteStorage();
  try {
    const response = await fetch("/api/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voter: voterId(storage), ...guess }),
    });
    if (response.status === 429) {
      const { error } = await response.json();
      if (typeof error === "string" && error) voteError = error;
    }
    if (!response.ok) throw new Error();
    voteTotals = await response.json() as Totals;
    savedGuess = guess;
    writeGuess(storage, guess);
    voteResults = true;
  } catch {
    voteError ||= "Couldn’t save your guess. Try again.";
  } finally {
    voteSaving = false;
    renderVote();
    if (voteOpen && voteResults) focusVisible("[data-vote-title]");
  }
}

function showVote(show: boolean): void {
  if (!votePage) return;
  voteOpen = show;
  votePage.hidden = !show;
  document.body.toggleAttribute("data-vote-open", show);
  for (const button of document.querySelectorAll(".header-vote[data-action]")) {
    button.setAttribute("aria-expanded", String(show));
  }
}

function restoreAfterVote(): void {
  showVote(false);
  writeAddress();
  window.scrollTo(0, voteScroll);
  if (voteOrigin?.offsetParent) voteOrigin.focus({ preventScroll: true });
  else focusVisible(".header-vote");
  voteOrigin = null;
}

function closeVote(): void {
  if (history.state?.vote) {
    if (!returningFromVote) {
      returningFromVote = true;
      history.back();
    }
  } else {
    restoreAfterVote();
  }
}

function openVote(origin: HTMLElement | null = null): void {
  if (!votePage || voteOpen) return;
  voteOrigin = origin;
  voteScroll = window.scrollY;
  if (origin) {
    // Keep the chapter/news URL. The extra entry lets browser Back close the vote.
    writeAddress();
    history.pushState({ vote: true }, "");
  }
  showVote(true);
  savedGuess ??= readGuess(voteStorage());
  if (savedGuess) {
    voteChoice = savedGuess.choice;
    voteYear = savedGuess.choice === "when" ? savedGuess.month.slice(0, 4) : undefined;
    voteMonth = savedGuess.choice === "when" ? savedGuess.month.slice(5) : undefined;
  }
  voteResults = savedGuess !== null;
  voteError = "";
  if (voteLoad !== "loading" && !voteTotals) void loadVoteTotals();
  renderVote();
  window.scrollTo(0, 0);
  if (voteBody) voteBody.scrollTop = 0;
  focusVisible("[data-vote-title]");
}

window.addEventListener("popstate", () => {
  returningFromVote = false;
  if (history.state?.vote) openVote();
  else if (voteOpen) restoreAfterVote();
});

function handleVote(action: string, control: HTMLElement): void {
  if (!voteCard) return;
  if (action === "vote-open") {
    openVote(control);
  } else if (action === "vote-back") {
    closeVote();
  } else if (action === "vote-change") {
    voteResults = false;
    renderVote();
    focusVisible('[data-vote-choice][aria-pressed="true"]');
  } else if (action === "vote-pick" && !voteSaving) {
    const { voteChoice: choice, voteYear: year, voteMonth: month } = control.dataset;
    if (choice === "already" || choice === "never" || choice === "when") voteChoice = choice;
    if (year) voteYear = year;
    if (month) voteMonth = month;
    voteError = "";
    renderVote();
  } else if (action === "vote-cast") {
    void castVote();
  }
}

function goToChapter(index: number, chapterStep = false): void {
  if (!STORY_ENABLED) return;
  const chapter = chapters[index];
  if (!chapter) return;
  chapterIndex = index;
  storyReturn = index;
  storyListOpen = false;
  itemId = null;
  companyId = null;
  day = chapter.date;
  resetZoom();
  render(false, chapterStep);
  // Start the chapter at its first line, whether the text or the desktop page scrolls.
  for (const panel of document.querySelectorAll<HTMLElement>('[data-sheet], .sheet > [data-block="story"]')) {
    panel.scrollTop = 0;
  }
  const column = document.querySelector<HTMLElement>(".story-column");
  if (column && column.offsetParent !== null && column.getBoundingClientRect().top < 0) {
    window.scrollTo({ top: 0 });
  }
}

// Leave Story for Explore on the same day, or the day reached by scrubbing.
function leaveStory(date: string, soon = false): void {
  chapterIndex = null;
  storyListOpen = false;
  itemId = null;
  resetZoom();
  day = date;
  render(soon);
  if (!soon) focusVisible(desktopLayout.matches ? "[data-slider]" : '.phone-timeline-card[aria-current="true"]');
}

function openStoryList(open: boolean): void {
  storyListOpen = open;
  render();
  focusVisible(open ? '[data-action="story-close"]' : '[data-action="story-open"]');
}

function setItem(item: NewsItem): void {
  const focused = fitPlayers || manual !== 1;
  const fallback = manual > 1 ? manual : 2;
  chapterIndex = null;
  storyListOpen = false;
  itemId = item.id;
  companyId = null;
  day = item.date;
  resetZoom(focused);
  // Refit to the new players, but stay zoomed even when there is no tighter fit.
  if (focused && (!fitPlayers || (layoutsReady && cameraView(1).z <= cameraView(1, []).z))) {
    manual = fallback;
  }
}

function selectItem(id: string): void {
  const item = byId.get(id);
  if (!item) return;
  setItem(item);
  render();
}

function snapToEdgeItem(date: string): boolean {
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (!first || !last) return false;
  const snapped = snapToItemDateRange(date, first.date, last.date);
  if (snapped === date) return false;
  chapterIndex = null;
  storyListOpen = false;
  setItem(date < first.date ? first : last);
  return true;
}

// Opening a company temporarily frames it. Back or tapping it again restores the previous view.
function chooseCompany(id: string): void {
  if (!companyById.has(id)) return;
  if (companyId === id) {
    clearCompany();
    return;
  }
  if (companyId === null) beforeCompany = { itemId, chapterIndex, storyListOpen, fitPlayers, manual, pan };
  chapterIndex = null;
  storyListOpen = false;
  companyId = id;
  itemId = null;
  resetZoom(true);
  render();
}

function clearCompany(): void {
  companyId = null;
  if (beforeCompany) {
    ({ itemId, chapterIndex, storyListOpen, fitPlayers, manual, pan } = beforeCompany);
    beforeCompany = null;
  } else {
    itemId = null;
    resetZoom();
  }
  render();
}

function step(direction: -1 | 1): void {
  const anchor = (itemId === null ? undefined : byId.get(itemId)) ?? latestOnOrBefore(ordered, day);
  const target = anchor
    ? neighbour(ordered, anchor.id, direction)
    : (ordered[direction === 1 ? 0 : ordered.length - 1] ?? null);
  if (target) selectItem(target.id);
}

function moveTo(date: string): void {
  day = date;
  // Dragging the slider frames nothing, so the view is the whole frame and the button keeps
  // the whole state until an item or a company is picked.
  resetZoom();
  itemId = null;
  render(true);
}

document.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const control = target?.closest<HTMLElement>("[data-news], [data-chapter], [data-action], [data-zoom]");
  if (!control) return;

  if (control.dataset.news) {
    selectItem(control.dataset.news);
    return;
  }
  if (control.dataset.chapter) {
    // A chapter chosen from the list closes the list; focus goes to the chapter it opened.
    const fromList = storyListOpen;
    goToChapter(Number(control.dataset.chapter) - 1);
    if (fromList) focusVisible('[data-bind="story-title"]');
    return;
  }

  const action = control.dataset.action;
  if (action?.startsWith("vote-")) {
    handleVote(action, control);
    return;
  }
  if (action === "timeline-zoom") {
    timelineZoomed = !timelineZoomed;
    updateTimeline(!desktopLayout.matches);
    return;
  } else if (action === "timeline-story") {
    goToChapter(storyReturn);
    focusVisible('[data-bind="story-title"]');
  } else if (action === "timeline-start") {
    const first = timelineEvents[0];
    if (chapterIndex !== null) goToChapter(0);
    else if (first) selectItem(first.id);
  } else if (action === "earlier") {
    step(-1);
  } else if (action === "later") {
    step(1);
  } else if (action === "latest") {
    const anchor = latestOnOrBefore(ordered, day);
    if (anchor) selectItem(anchor.id);
  } else if (action === "company-back") {
    clearCompany();
  } else if (action === "chapter-earlier") {
    if (chapterIndex !== null) goToChapter(chapterIndex - 1, true);
  } else if (action === "chapter-next") {
    if (chapterIndex !== null) {
      if (chapterIndex === chapters.length - 1) {
        leaveStory(day);
      } else {
        goToChapter(chapterIndex + 1, true);
      }
    }
  } else if (action === "story-explore") {
    if (chapterIndex !== null) leaveStory(day);
  } else if (action === "story-open") {
    openStoryList(true);
  } else if (action === "story-close") {
    openStoryList(false);
  }

  if (control.dataset.zoom === "fit") {
    const toWhole = fitPlayers || manual !== 1;
    resetZoom(!toWhole);
    if (!toWhole && (!fitPlayers || (layoutsReady && cameraView(1).z <= cameraView(1, []).z))) {
      manual = 2;
    }
    render();
  }
});

// Escape closes the chapter list, as a dialog would.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (voteOpen) closeVote();
  else if (storyListOpen) openStoryList(false);
});

// The slider's value is a place on the line from 0 to 10000, so a drag lands on the nearest day.
// In Story a chapter's day jumps to that chapter, and any other day leaves Story for Explore.
// One step of the value is not one day, so Left and Right (and Up and Down) move a day and Home
// and End jump to the first and last day, handled here rather than by the browser.
function sliderTo(date: string): void {
  if (snapToEdgeItem(date)) {
    render(true);
    return;
  }
  const chapterAt = chapters.findIndex((chapter) => chapter.date === date);
  if (chapterIndex !== null && chapterAt >= 0) {
    goToChapter(chapterAt);
    return;
  }
  if (chapterIndex !== null) {
    leaveStory(date, true);
    return;
  }
  moveTo(date);
}

for (const slider of document.querySelectorAll<HTMLInputElement>("[data-strip-slider]")) {
  const jump = (percent: number) => {
    const date = strip.dateOf(percent);
    if (snapToEdgeItem(date)) {
      timelineZoomed = true;
      render();
      return;
    }
    const nearest = timelineEvents.reduce<NewsItem | null>((best, item) =>
      !best || Math.abs(Date.parse(item.date) - Date.parse(date)) < Math.abs(Date.parse(best.date) - Date.parse(date)) ? item : best, null);
    if (!nearest) return;
    timelineZoomed = true;
    if (chapterIndex !== null) {
      sliderTo(nearest.date);
    } else {
      selectItem(nearest.id);
    }
  };
  slider.addEventListener("input", () => jump(Number(slider.value) / 100));
  slider.addEventListener("keydown", (event) => {
    const anchor = (itemId === null ? null : byId.get(itemId)) ?? latestOnOrBefore(ordered, day);
    const at = anchor ? timelineEvents.indexOf(anchor) : 0;
    let index: number;
    if (event.key === "Home") index = 0;
    else if (event.key === "End") index = timelineEvents.length - 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") index = at - 1;
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") index = at + 1;
    else return;
    event.preventDefault();
    const item = timelineEvents[Math.max(0, Math.min(timelineEvents.length - 1, index))];
    if (item) jump(strip.percentOf(item.date));
  });
}

function startTimelineScrub(pointerId: number): void {
  scrubPointer = pointerId;
  // Hold the mapping still under the pointer, including when a glide was interrupted.
  if (timelineFrame !== null) cancelAnimationFrame(timelineFrame);
  timelineFrame = null;
  glideHandleX = undefined;
  timelineTarget = visibleTimeline;
}

for (const slider of document.querySelectorAll<HTMLInputElement>("[data-slider]")) {
  const scrubTo = (percent: number) => {
    const place = windowPlace(percent, visibleTimeline);
    const first = timelineEvents[0];
    const last = timelineEvents[timelineEvents.length - 1];
    // Test the position before rounding it to a day, so the rail beyond an end dot snaps
    // to that item even when it rounds to the same date.
    const edge = first && place <= scale.percentOf(first.date) ? first
      : last && place >= scale.percentOf(last.date) ? last : null;
    if (edge) {
      chapterIndex = null;
      storyListOpen = false;
      setItem(edge);
      render(true);
      return;
    }
    sliderTo(scale.dateOf(place));
  };
  const line = slider.closest<HTMLElement>("[data-timeline]");
  let press: { id: number; x: number; y: number; dragging: boolean; rail: boolean; dot?: HTMLElement } | null = null;
  slider.addEventListener("input", () => {
    // A native range input can fire during a phone tap, before pointerup. Only the
    // rail's pointer handlers should change the date for that gesture.
    if (press?.rail) {
      const painted = line?.style.getPropertyValue("--timeline-current");
      if (painted) slider.value = String(Math.round(parseFloat(painted) * 100));
      return;
    }
    scrubTo(Number(slider.value) / 100);
  });
  slider.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0 || !desktopLayout.matches) return;
    startTimelineScrub(event.pointerId);
  });
  slider.addEventListener("keydown", (event) => {
    const at = dayIndex(day);
    let to: number;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") to = at - 1;
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") to = at + 1;
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = lastDay;
    else return;
    event.preventDefault();
    sliderTo(dateAt(Math.min(lastDay, Math.max(0, to))));
  });

  if (!line) continue;
  line.addEventListener("pointerdown", (event) => {
    if (press || !event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    const rail = !desktopLayout.matches && event.target === slider;
    const control = rail ? slider : event.target.closest<HTMLButtonElement>(".timeline-dot");
    if (!control) return;
    // On phone, wait for the release to distinguish a nearest-dot tap from a calendar drag.
    if (rail) event.preventDefault();
    // Remember the mark under the finger before another glide frame moves the dots.
    let dot: HTMLElement | undefined;
    if (rail) {
      const x = event.clientX - line.getBoundingClientRect().left;
      let distance = Infinity;
      for (const candidate of line.querySelectorAll<HTMLElement>(".timeline-dot")) {
        if (!candidate.offsetHeight) continue;
        const gap = Math.abs(timelineDotX(candidate) - x);
        if (gap >= distance) continue;
        distance = gap;
        dot = candidate;
      }
    }
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false, rail, dot };
    control.setPointerCapture(event.pointerId);
  });
  line.addEventListener("pointermove", (event) => {
    if (!press || event.pointerId !== press.id) return;
    if (!press.dragging) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 6) return;
      press.dragging = true;
      startTimelineScrub(event.pointerId);
      // A synthetic pointerdown cannot start a native range drag. Transfer capture so the
      // release is not a dot click, and use the same date mapping as the range's input event.
      slider.setPointerCapture(event.pointerId);
    }
    const { left, width } = line.getBoundingClientRect();
    if (width > 0) scrubTo(Math.max(0, Math.min(100, 100 * (event.clientX - left) / width)));
  });
  const endPress = (event: PointerEvent) => {
    if (event.pointerId === press?.id) {
      const dot = !press.dragging && event.type === "pointerup" ? press.dot : undefined;
      press = null;
      if (dot?.dataset.news) selectItem(dot.dataset.news);
      else if (dot?.dataset.chapter) goToChapter(Number(dot.dataset.chapter) - 1);
    }
    if (event.pointerId === scrubPointer) {
      scrubPointer = null;
      updateTimeline(true);
    }
  };
  window.addEventListener("pointerup", endPress);
  window.addEventListener("pointercancel", endPress);
  line.addEventListener("lostpointercapture", (event) => {
    // Losing the dot's capture is expected when the slider takes over.
    if (!slider.hasPointerCapture(event.pointerId)) endPress(event);
  });
}

// A bubble is a button: a click or a tap on it, or Tab to it and Enter or Space, opens that
// company's panel in the text column. While the view is zoomed in, the picture can also be
// dragged around: the pan is kept in the bubble's own units, so screen pixels are turned into
// units with the SVG's on-screen size and the current zoom. A move under PAN_TAP_PX is a tap,
// so tapping a company still opens it.
const PAN_TAP_PX = 6;
const PAN_STEP = 5; // the arrow keys move the view this many units

for (const svg of document.querySelectorAll<SVGSVGElement>("[data-bubble]")) {
  const panningView = (): CameraView | null => {
    if (!layoutsReady || (!fitPlayers && manual === 1)) return null;
    const view = cameraView(manual);
    return view.z > 1 ? view : null;
  };
  const centre = { x: 50, y: 50 };
  const framePoint = (x: number, y: number) => {
    const box = svg.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return centre;
    return { x: 100 * (x - box.left) / box.width, y: 100 * (y - box.top) / box.height };
  };
  const zoom = (factor: number, from = centre, to = from): void => {
    if (!layoutsReady) return;
    const view = cameraView(manual);
    const whole = cameraView(1, []);
    const shown = panView(view, clampPan(view, pan));
    const next = zoomBy(shown, factor, from, to, whole.z);
    if (next.z === whole.z) {
      resetZoom();
    } else {
      // The manual factor multiplies the current automatic fit, not the previous zoom.
      manual = next.z / cameraView(1).z;
      const base = cameraView(manual);
      pan = clampPan(base, { dx: next.cx - base.cx, dy: next.cy - base.cy });
    }
    drawBubble(true);
    // A wheel or pinch zoom changes the saved whole/focused state without a render.
    saveVisit();
  };

  svg.setAttribute("tabindex", "0");
  let suppressTap = false;
  svg.addEventListener("click", (event) => {
    const id = event.detail === 0
      ? (event.target as Element).closest("[data-company]")?.getAttribute("data-company")
      : !suppressTap && bubbleAtPoint(svg, event.clientX, event.clientY);
    if (!id) return;
    // Clicking a bubble that already had keyboard focus can leave it focus-visible.
    // Do not clear focus for keyboard or assistive-technology activation.
    const focused = document.activeElement;
    if (event.detail !== 0 && focused instanceof SVGElement
      && focused.matches(".bubble") && svg.contains(focused)) focused.blur();
    chooseCompany(id);
  });
  svg.addEventListener("wheel", (event) => {
    event.preventDefault();
    const pageHeight = event.deltaMode === 2 ? svg.getBoundingClientRect().height || window.innerHeight : 1;
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : pageHeight);
    if (pixels !== 0) zoom(Math.exp(-pixels * 0.002), framePoint(event.clientX, event.clientY));
  }, { passive: false });
  svg.addEventListener("keydown", (event) => {
    if (event.target !== svg) {
      if (event.key !== "Enter" && event.key !== " ") return;
      const id = (event.target as Element).closest("[data-company]")?.getAttribute("data-company");
      if (!id) return;
      event.preventDefault();
      chooseCompany(id);
      return;
    }
    if (event.key === "+" || event.key === "=" || event.key === "-") {
      event.preventDefault();
      zoom(event.key === "-" ? 1 / 1.25 : 1.25);
      return;
    }
    let dx = 0;
    let dy = 0;
    if (event.key === "ArrowLeft") dx = -PAN_STEP;
    else if (event.key === "ArrowRight") dx = PAN_STEP;
    else if (event.key === "ArrowUp") dy = -PAN_STEP;
    else if (event.key === "ArrowDown") dy = PAN_STEP;
    else return;
    const view = panningView();
    if (view === null) return;
    event.preventDefault();
    pan = clampPan(view, { dx: pan.dx + dx, dy: pan.dy + dy });
    drawBubble(false);
  });

  type Point = { x: number; y: number };
  const touches = new Map<number, Point>();
  const pinch = () => {
    const [a, b] = touches.values();
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      midpoint: framePoint((a.x + b.x) / 2, (a.y + b.y) / 2),
    };
  };
  let drag: { id: number; x: number; y: number; moved: number; captured: boolean } | null = null;

  svg.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.pointerType === "touch") {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size > 1) {
        suppressTap = true;
        drag = null;
        svg.classList.remove("is-panning");
        for (const id of touches.keys()) svg.setPointerCapture(id);
        return;
      }
    }
    if (drag !== null) return;
    suppressTap = false;
    const canPan = panningView() !== null;
    if (!canPan && event.pointerType !== "touch") return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: 0, captured: false };
    if (canPan) event.preventDefault();
  });

  svg.addEventListener("pointermove", (event) => {
    if (touches.has(event.pointerId)) {
      const before = touches.size >= 2 ? pinch() : null;
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (before !== null) {
        const after = pinch();
        if (before.distance > 0 && after.distance > 0) {
          zoom(after.distance / before.distance, before.midpoint, after.midpoint);
        }
        return;
      }
    }
    if (drag === null || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.moved += Math.hypot(dx, dy);
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.moved < PAN_TAP_PX) return;
    suppressTap = true;
    const view = panningView();
    if (view === null) return;
    if (!drag.captured) {
      drag.captured = true;
      svg.setPointerCapture(event.pointerId);
      svg.classList.add("is-panning");
    }
    const size = svg.getBoundingClientRect().width;
    const units = size > 0 ? 100 / (size * view.z) : 0;
    pan = clampPan(view, { dx: pan.dx - dx * units, dy: pan.dy - dy * units });
    drawBubble(true);
  });

  const endPointer = (event: PointerEvent): void => {
    touches.delete(event.pointerId);
    if (drag?.id !== event.pointerId) return;
    drag = null;
    svg.classList.remove("is-panning");
  };
  svg.addEventListener("pointerup", endPointer);
  svg.addEventListener("pointercancel", endPointer);
  svg.addEventListener("pointerleave", (event) => {
    if (!svg.hasPointerCapture(event.pointerId) && !drag?.captured) endPointer(event);
  });
}

// The address is read once, then the page is drawn. A chapter opens Story on its day; without
// one, ?news=, ?company= or ?date= picks the view. Otherwise every bubble opens its first chapter.
function readAddress(): void {
  const params = new URLSearchParams(window.location.search);
  const exploreAddress = params.has("news") || params.has("company") || params.has("date");
  // ?chapter=3 opens chapter 3; a plain visit or an invalid chapter opens the first.
  if (STORY_ENABLED && chapters.length > 0 && (params.has("chapter") || !exploreAddress)) {
    const wanted = Number(params.get("chapter"));
    const at = Number.isInteger(wanted) && wanted >= 1 && wanted <= chapters.length ? wanted - 1 : 0;
    chapterIndex = at;
    storyReturn = at;
    storyListOpen = false;
    itemId = null;
    companyId = null;
    day = chapters[at].date;
    resetZoom();
    return;
  }
  const wantedId = params.get("news");
  const wanted = wantedId ? byId.get(wantedId) : undefined;
  if (wanted) {
    itemId = wanted.id;
    day = wanted.date;
    resetZoom(true);
    return;
  }
  const wantedDate = params.get("date");
  // Kept inside the range of the slider, and written back as a real calendar day.
  const calendarDate =
    wantedDate && /^\d{4}-\d{2}-\d{2}$/.test(wantedDate) && !Number.isNaN(Date.parse(wantedDate))
      ? dateAt(Math.min(lastDay, Math.max(0, dayIndex(wantedDate))))
      : null;
  if (calendarDate && snapToEdgeItem(calendarDate)) return;
  const wantedCompany = params.get("company");
  const company = wantedCompany ? companyById.get(wantedCompany) : undefined;
  if (company) {
    companyId = company.id;
    itemId = null;
    day = calendarDate ?? lastDate;
    resetZoom(true);
    return;
  }
  if (calendarDate) {
    itemId = null;
    day = calendarDate;
    return;
  }
  if (exploreAddress) {
    // An invalid Explore address opens the whole frame on the set's last data day.
    itemId = null;
    day = lastDate;
  }
}

restoreTabLinks(compareLinks, visitStorage);
const savedVisit = readVisit(window.location.pathname, visitStorage);
const startsOnVote = !isPast && new URLSearchParams(location.search).has("vote");
const resumesVote = !isPast && history.state?.vote === true;
readAddress();
// Restore zoom only when the saved address matches the view just opened.
if (!startsOnVote && savedVisit && savedVisit.address === stateAddress()) {
  if (savedVisit.zoom === "focused") {
    resetZoom(true);
    if (!fitPlayers) manual = 2;
  } else if (savedVisit.zoom === "whole") {
    resetZoom();
  }
}
mountTimeline();
if (startsOnVote || resumesVote) openVote();
render();
void prepareLayouts().catch((error: unknown) => console.error(error));

function timelineDotX(dot: HTMLElement): number {
  return dot.offsetLeft + parseFloat(dot.style.getPropertyValue("--dot-center"));
}

// Keep isolated targets 44px wide and split crowded targets at their midpoint.
function placeTimelineDots(inner: HTMLElement): void {
  if (!inner.clientWidth) return;
  const dots = Array.from(inner.querySelectorAll<HTMLButtonElement>(".timeline-dot"))
    .filter((dot) => dot.offsetHeight > 0)
    .map((dot) => ({ dot, x: Number.parseFloat(dot.style.left) * inner.clientWidth / 100 }))
    .sort((a, b) => a.x - b.x);
  // Fan out coincident or nearly coincident dots so each has its own reachable centre.
  const phoneZoom = !desktopLayout.matches && timelineZoomed && chapterIndex === null;
  const spacing = phoneZoom ? Math.min(44, inner.clientWidth / Math.max(1, dots.length - 1)) : 10;
  let start = 0;
  let end = inner.clientWidth;
  if (phoneZoom && dots.length > 0) {
    const rail = inner.querySelector("[data-slider]")?.getBoundingClientRect();
    const left = inner.getBoundingClientRect().left;
    if (rail) {
      const first = Math.max(start, rail.left - left + 22);
      const last = Math.min(end, rail.right - left - 22);
      // When the rail fits full targets, keep the ends reachable too.
      if (last - first >= 44 * (dots.length - 1)) {
        start = first;
        end = last;
      }
    }
  }
  dots.forEach((entry, index) => {
    const previous = dots[index - 1];
    entry.x = previous ? Math.max(entry.x, previous.x + spacing) : Math.max(entry.x, start);
  });
  for (let index = dots.length - 1; index >= 0; index--) {
    const next = dots[index + 1];
    dots[index].x = Math.min(dots[index].x, next ? next.x - spacing : end);
  }
  dots.forEach(({ dot, x }, index) => {
    const previous = dots[index - 1];
    const next = dots[index + 1];
    const left = Math.max(x - 22, previous ? (previous.x + x) / 2 : -22);
    const right = Math.min(x + 22, next ? (x + next.x) / 2 : inner.clientWidth + 22);
    const dateX = Number.parseFloat(dot.style.left) * inner.clientWidth / 100;
    dot.style.setProperty("--dot-left", `${left - dateX}px`);
    dot.style.setProperty("--dot-width", `${right - left}px`);
    dot.style.setProperty("--dot-center", `${x - left}px`);
  });
}

// Measure wrapped titles and keep them clear of the flag and the burst line.
function placeTimelineLabels(): void {
  const inner = document.querySelector<HTMLElement>("[data-timeline]");
  if (!inner?.clientWidth) return;
  const story = document.body.dataset.mode === "story";
  const selected = itemId ?? latestOnOrBefore(ordered, day)?.id;
  const currentChapter = chapterIndex === null ? null : chapters[chapterIndex];
  const labels = Array.from(inner.querySelectorAll<HTMLElement>(story
    ? "[data-story-label]"
    : '[data-timeline-id]:not([data-outside="true"])'));
  const bounds = inner.getBoundingClientRect();
  const burstLine = inner.querySelector<HTMLElement>(".timeline-burst")?.getBoundingClientRect();
  const spans = burstLine?.width && burstLine.height ? {
    left: { left: 0, right: Math.max(0, burstLine.left - bounds.left - 8) },
    right: { left: Math.min(bounds.width, burstLine.right - bounds.left + 8), right: bounds.width },
  } : null;
  const anchors = labels.map((label) => {
    label.hidden = story
      ? !!currentChapter && label.textContent?.trim() === currentChapter.title
      : label.dataset.timelineId === selected;
    const percent = Number.parseFloat(label.style.left);
    if (!spans) {
      label.style.removeProperty("--label-span");
      return { percent };
    }
    const x = percent / 100 * bounds.width;
    // Keep labels on their date's side; a date at the marker uses the roomier side.
    const span = x <= spans.left.right ? spans.left : x >= spans.right.left ? spans.right
      : spans.left.right >= spans.right.right - spans.right.left ? spans.left : spans.right;
    label.style.setProperty("--label-span", `${span.right - span.left}px`);
    return { percent, span };
  });

  const boxes = labels.flatMap((label, index) => {
    const { width, height } = label.getBoundingClientRect();
    return width > 0 && height > 0 && height <= 28 ? [{
      id: String(index), ...anchors[index], width, height,
    }] : [];
  });
  const reserved: LabelRect[] = [];
  for (const element of inner.querySelectorAll("[data-current-flag], [data-timeline-current]")) {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    reserved.push({ left: left - bounds.left, right: right - bounds.left, top: top - bounds.top, bottom: bottom - bounds.top });
  }
  const style = getComputedStyle(inner);
  const row = (name: string) => Number.parseFloat(style.getPropertyValue(`--label-${name}`));
  const placed = placeLabels(boxes, bounds.width, {
    above: [row("near-above"), row("far-above")],
    below: [row("near-below"), row("far-below")],
    height: bounds.height,
    reserved,
  });
  labels.forEach((label, index) => {
    const spot = placed.get(String(index));
    label.hidden = !spot;
    if (!spot) return;
    label.dataset.side = spot.side;
    label.dataset.row = String(spot.row);
    label.dataset.align = spot.align;
    label.style.marginLeft = `${spot.shift}px`;
  });
}

desktopLayout.addEventListener("change", mountTimeline);
window.addEventListener("resize", drawTimeline);
const timelineInner = document.querySelector<HTMLElement>("[data-timeline]");
if (timelineInner) new ResizeObserver(drawTimeline).observe(timelineInner);
window.addEventListener("resize", fitDesktopStoryTitle);
document.fonts.ready.then(() => {
  drawTimeline();
  fitDesktopStoryTitle();
}, () => {});

// Keep the phone's map square below the toolbar and above the sheet as the sheet changes height.
// Desktop has its own map.
const phoneMap = document.querySelector<HTMLElement>(".layout-phone")!;
const mapBubble = phoneMap.querySelector<HTMLElement>(".map-bubble")!;
const mapTop = phoneMap.querySelector<HTMLElement>(".map-top")!;
const mapSheet = phoneMap.querySelector<HTMLElement>("[data-sheet]")!;

function sizeMapBubble(): void {
  if (desktopLayout.matches) return;
  const map = phoneMap.getBoundingClientRect();
  const top = mapTop.getBoundingClientRect().bottom - map.top;
  // The story sheet and map both account for the toolbar height.
  mapSheet.style.setProperty("--map-top-bottom", `${top}px`);
  const bottom = mapSheet.getBoundingClientRect().top - map.top;
  const size = Math.max(0, Math.min(560, map.width - 24, bottom - top - 24));
  mapBubble.style.width = `${size}px`;
  mapBubble.style.left = `${(map.width - size) / 2}px`;
  mapBubble.style.top = `${(top + bottom - size) / 2}px`;
}

sizeMapBubble();
const mapResize = new ResizeObserver(sizeMapBubble);
for (const element of [phoneMap, mapTop, mapSheet]) mapResize.observe(element);

// The phone's sheet docks to just the handle, a title line and the timeline. Drag or tap the
// handle to switch states; the choice is kept on this device.
const SHEET_KEY = "aibubble.sheet";
const SHEET_SNAP_MS = 200;
const sheetMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function readSheetState(): SheetState {
  try {
    return localStorage.getItem(SHEET_KEY) === "docked" ? "docked" : "open";
  } catch {
    // Storage can be blocked (a private window); the sheet then starts open, as on a first visit.
    return "open";
  }
}

function writeSheetState(state: SheetState): void {
  try {
    localStorage.setItem(SHEET_KEY, state);
  } catch {
    // Nothing to do: the choice is simply not remembered.
  }
}

// The sheet's own height in one of the two states, from the stylesheet's layout. A height set by
// a drag or a snap is put aside for the measurement and put back afterwards, so a second drag can
// start while the first is still settling.
function sheetHeight(sheet: HTMLElement, state: SheetState): number {
  const before = sheet.dataset.sheetState;
  const height = sheet.style.height;
  const maxHeight = sheet.style.maxHeight;
  sheet.style.removeProperty("height");
  sheet.style.removeProperty("max-height");
  sheet.dataset.sheetState = state;
  const measured = sheet.getBoundingClientRect().height;
  if (before === undefined) delete sheet.dataset.sheetState;
  else sheet.dataset.sheetState = before;
  if (height !== "") sheet.style.height = height;
  if (maxHeight !== "") sheet.style.maxHeight = maxHeight;
  return measured;
}

function clearSheetHeight(sheet: HTMLElement): void {
  sheet.style.removeProperty("height");
  sheet.style.removeProperty("max-height");
  sheet.classList.remove("is-dragging", "is-snapping");
}

// What the page shows: the sheet in its state, and the handle saying what a press would do.
function showSheetState(sheet: HTMLElement, state: SheetState): void {
  sheet.dataset.sheetState = state;
  const handle = sheet.querySelector<HTMLButtonElement>("[data-sheet-handle]");
  handle?.setAttribute("aria-expanded", String(state === "open"));
  handle?.setAttribute("aria-label", state === "open" ? "Show less" : "Show more");
  drawTimeline();
}

for (const sheet of document.querySelectorAll<HTMLElement>("[data-sheet]")) {
  const handle = sheet.querySelector<HTMLButtonElement>("[data-sheet-handle]");
  if (!handle) continue;
  showSheetState(sheet, readSheetState());

  let snapTimer: ReturnType<typeof setTimeout> | null = null;
  let drag: {
    id: number;
    startState: SheetState;
    startX: number;
    startY: number;
    startHeight: number;
    height: number;
    time: number;
    velocity: number;
    moved: number;
    docked: number;
    open: number;
  } | null = null;

  const stopSnap = (): void => {
    if (snapTimer === null) return;
    clearTimeout(snapTimer);
    snapTimer = null;
  };

  // From the height the pointer left the sheet at to the state's own height: about 200ms, or at
  // once when the device asks for reduced motion. Opening puts the panel's content in place first,
  // so it is uncovered as the sheet grows; closing leaves it in place until the sheet arrives, so
  // the panel never slides down empty.
  const settle = (state: SheetState, from: number, to: number): void => {
    stopSnap();
    sheet.classList.remove("is-dragging");
    writeSheetState(state);
    if (sheetMotion.matches || Math.abs(to - from) < 1) {
      showSheetState(sheet, state);
      clearSheetHeight(sheet);
      return;
    }
    if (state === "open") showSheetState(sheet, state);
    sheet.style.maxHeight = "none";
    sheet.style.height = `${from}px`;
    // The browser has to take in the starting height before the transition can move it.
    void sheet.offsetHeight;
    sheet.classList.add("is-snapping");
    sheet.style.height = `${to}px`;
    snapTimer = setTimeout(() => {
      snapTimer = null;
      showSheetState(sheet, state);
      clearSheetHeight(sheet);
    }, SHEET_SNAP_MS + 50);
  };

  const toggle = (): void => {
    const docked = sheetHeight(sheet, "docked");
    const open = sheetHeight(sheet, "open");
    const state: SheetState = sheet.dataset.sheetState === "docked" ? "open" : "docked";
    settle(state, sheet.getBoundingClientRect().height, state === "open" ? open : docked);
  };

  // Toggle on click, not pointerup: a touch click must land before the sheet moves away.
  let dragged = false;
  handle.addEventListener("click", (event) => {
    if (event.detail === 0 || !dragged) toggle();
  });

  handle.addEventListener("pointerdown", (event) => {
    if (drag !== null) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const docked = sheetHeight(sheet, "docked");
    const open = sheetHeight(sheet, "open");
    // A layout that is not showing (desktop) has no height to drag.
    if (open <= 1) return;
    const startState: SheetState = sheet.dataset.sheetState === "docked" ? "docked" : "open";
    const startHeight = sheet.getBoundingClientRect().height;
    dragged = false;
    drag = {
      id: event.pointerId,
      startState,
      startX: event.clientX,
      startY: event.clientY,
      startHeight,
      height: startHeight,
      time: event.timeStamp,
      velocity: 0,
      moved: 0,
      docked,
      open,
    };
    handle.setPointerCapture(event.pointerId);
  });

  handle.addEventListener("pointermove", (event) => {
    if (drag === null || drag.id !== event.pointerId) return;
    // The panel's edge follows the finger between the two heights, never past them.
    const travel = drag.startY - event.clientY;
    const height = Math.min(drag.open, Math.max(drag.docked, drag.startHeight + travel));
    const elapsed = Math.max(1, event.timeStamp - drag.time);
    drag.velocity = (height - drag.height) / elapsed;
    drag.time = event.timeStamp;
    drag.height = height;
    drag.moved = Math.max(drag.moved, Math.hypot(event.clientX - drag.startX, travel));
    if (!dragged) {
      if (drag.moved < SHEET_TAP_PX) return;
      dragged = true;
      stopSnap();
      sheet.classList.remove("is-snapping");
      if (drag.startState === "docked") showSheetState(sheet, "open");
      sheet.style.maxHeight = "none";
      sheet.classList.add("is-dragging");
    }
    sheet.style.height = `${height}px`;
  });

  const endDrag = (event: PointerEvent): void => {
    if (drag === null || drag.id !== event.pointerId) return;
    const { height, docked, open, velocity } = drag;
    drag = null;
    if (!dragged) return;
    const state = snapSheet(height, docked, open, velocity);
    settle(state, height, state === "open" ? open : docked);
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
}

// The phone story block scrolls its own text. While scrolled down, a line cut at the top edge
// should read as "more above": the text fades out over its top 14px (explore.css). Toggled here;
// at scrollTop 0 there is no mask, so the kicker line stays fully visible.
const phoneStory = phoneSheet.querySelector<HTMLElement>('[data-block="story"]');
if (phoneStory) {
  phoneStory.addEventListener(
    "scroll",
    () => phoneStory.toggleAttribute("data-story-scrolled", phoneStory.scrollTop > 0),
    { passive: true },
  );
}
