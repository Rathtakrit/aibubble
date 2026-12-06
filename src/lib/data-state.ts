import { setFirstDay } from "./timeline.ts";

export type DataStatus = "sample" | "draft" | "approved";

export type Company = {
  id: string;
  name: string;
  kind: "listed" | "private" | "group";
  ticker?: string;
  members?: string[];
  first_mention: string;
  // The last day the company is in the picture: the day it was bought, failed or was taken over.
  // It is gone from the next day. Absent when it is still there at the end of the set.
  ended?: string;
  source: string;
};

export type ValuePoint = {
  company: string;
  date: string;
  value_usd_bn: number;
  what: string;
  source: string;
};

export type Deal = {
  id: string;
  date: string;
  from: string;
  to: string;
  // The id the data set lists in its meta.json kinds, or one of the AI set's investment, cloud
  // and chip.
  kind: string;
  amount_usd_bn: number | null;
  amount_type: "paid" | "committed" | "up to" | "reported";
  title: string;
  source: string;
};

export type NewsItem = {
  id: string;
  date: string;
  title: string;
  summary: string;
  players: string[];
  kind: "science" | "money";
  key_date: boolean;
  // A smaller event: a blue dot on the timeline rather than a red one, never both.
  small_date?: boolean;
  // The short text the timeline shows for the item, in place of its title.
  label?: string;
  source: string;
};

// One kind of money line: the id the data uses and the plain name the page shows.
export type DealKind = { id: string; label: string };

export type DatasetId = "ai" | "dotcom" | "housing";

// The shape of a past folder's meta.json: what the folder holds and the days it covers.
export type Burst = { date: string; source: string };
export type MetaFile = { first_day: string; last_day: string; kinds: DealKind[]; burst?: Burst };

// One data set: its four files, deal kinds, and date range.
export type Dataset = {
  id: DatasetId;
  status: DataStatus;
  companies: Company[];
  values: ValuePoint[];
  deals: Deal[];
  news: NewsItem[];
  kinds: DealKind[];
  firstDay: string;
  // Null when the set ends on the latest day in its files, as the AI bubble's always has.
  lastDay: string | null;
  burst?: Burst;
};

const DAY_MS = 86_400_000;

// The latest day any of the set's files mentions.
export function latestDateOf(set: Pick<Dataset, "companies" | "values" | "deals" | "news" | "firstDay">): string {
  let latest = set.firstDay;
  for (const point of set.values) if (point.date > latest) latest = point.date;
  for (const deal of set.deals) if (deal.date > latest) latest = deal.date;
  for (const item of set.news) if (item.date > latest) latest = item.date;
  for (const company of set.companies) if (company.first_mention > latest) latest = company.first_mention;
  return latest;
}

export function companiesOf(file: { items: unknown[] }): Company[] {
  return file.items as unknown as Company[];
}

// The active data set's files. Populated by activateDataset (called on load in data.ts and explore.ts).
export let datasetId: DatasetId = "ai";
export let status: DataStatus = "draft";
export let companies: Company[] = [];
export let values: ValuePoint[] = [];
export let deals: Deal[] = [];
export let news: NewsItem[] = [];
export let kinds: DealKind[] = [];
export let burst: Burst | undefined = undefined;
// The last day of the set: its meta.json last_day for a past one, the latest date in the files
// for the AI bubble.
export let LAST_DAY = "2022-11-30";

// Makes one data set active for everything that follows. The day scale starts on its first day
// too (see FIRST_DAY in timeline.ts).
export function activateDataset(set: Dataset): void {
  datasetId = set.id;
  status = set.status;
  companies = set.companies;
  values = set.values;
  deals = set.deals;
  news = set.news;
  kinds = set.kinds;
  burst = set.burst;
  LAST_DAY = set.lastDay ?? latestDateOf(set);
  setFirstDay(set.firstDay);
}

// The three money-line colours, in order: a set's first, second and third kind use them.
const KIND_COLOURS = ["investment", "cloud", "chip"] as const;

// The colour a deal kind is drawn in: its place in the active set's kind list picks one of the
// three. A kind the set does not list is drawn in the quiet ink colour.
export function kindColour(kind: string): string {
  const at = kinds.findIndex((one) => one.id === kind);
  return at >= 0 ? (KIND_COLOURS[at] ?? "ink-2") : "ink-2";
}

// The pill's colour class: Science and Money have their own, and a deal kind takes the colour
// of its money line.
export function pillClass(kind: string): string {
  if (kind === "science" || kind === "money") return kind;
  return kindColour(kind);
}

// What the pill says: "Science", "Money", or the active set's own name for its deal kind.
export function pillLabel(kind: string): string {
  if (kind === "science") return "Science";
  if (kind === "money") return "Money";
  return kinds.find((one) => one.id === kind)?.label ?? kind;
}

function utcDay(date: string): number {
  return Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10)),
  ) / DAY_MS;
}

type IndexedPoint = { date: string; day: number; value: number; point: ValuePoint };
const valueIndexCache = new WeakMap<ValuePoint[], Map<string, IndexedPoint[]>>();

function companyPoints(points: ValuePoint[], companyId: string): IndexedPoint[] | undefined {
  let index = valueIndexCache.get(points);
  if (!index) {
    index = new Map();
    for (const point of points) {
      const entry: IndexedPoint = {
        date: point.date,
        day: utcDay(point.date),
        value: point.value_usd_bn,
        point,
      };
      const list = index.get(point.company);
      if (list) list.push(entry);
      else index.set(point.company, [entry]);
    }
    for (const list of index.values()) {
      list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    }
    valueIndexCache.set(points, index);
  }
  return index.get(companyId);
}

// The company's value on that day: a straight line between its neighbouring points,
// flat before the first point and after the last. Null if it has no points.
export function valueOn(points: ValuePoint[], companyId: string, date: string): number | null {
  const own = companyPoints(points, companyId);
  if (!own || own.length === 0) return null;
  if (date <= own[0].date) return own[0].value;

  const last = own[own.length - 1];
  if (date >= last.date) return last.value;

  let low = 1;
  let high = own.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (own[mid].date < date) low = mid + 1;
    else high = mid;
  }
  const before = own[low - 1];
  const after = own[low];
  const span = after.day - before.day;
  if (span === 0) return after.value;
  return before.value + ((after.value - before.value) * (utcDay(date) - before.day)) / span;
}

// The sourced point behind the value shown on that day: the company's latest point on or
// before the day, or its first point when the day is earlier than all of them. Null with no
// points.
export function valuePointOn(points: ValuePoint[], companyId: string, date: string): ValuePoint | null {
  const own = companyPoints(points, companyId);
  if (!own || own.length === 0) return null;
  if (date < own[0].date) return own[0].point;
  let low = 0;
  let high = own.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (own[mid].date <= date) low = mid;
    else high = mid - 1;
  }
  return own[low].point;
}

// A company is shown from its first_mention to its ended day, both included.
export function isShown(company: Company, date: string): boolean {
  if (date < company.first_mention) return false;
  return company.ended === undefined || date <= company.ended;
}
