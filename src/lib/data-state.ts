import { setFirstDay } from "./timeline.ts";

export type DataStatus = "sample" | "draft" | "approved";

export type Company = {
  id: string;
  name: string;
  kind: "listed" | "private" | "group";
  ticker?: string;
  members?: string[];
  first_mention: string;
  ended?: string;
  source: string;
};

export type ValuePoint = {
  readonly company: string;
  readonly date: string;
  readonly value_usd_bn: number;
  readonly what: string;
  readonly source: string;
};

export type Deal = {
  id: string;
  date: string;
  from: string;
  to: string;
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
  small_date?: boolean;
  label?: string;
  source: string;
};

export type DealKind = { id: string; label: string };

export type DatasetId = "ai" | "dotcom" | "housing";

export type Burst = { date: string; source: string };
export type MetaFile = { first_day: string; last_day: string; kinds: DealKind[]; burst?: Burst };

export type Dataset = {
  id: DatasetId;
  status: DataStatus;
  companies: Company[];
  values: readonly ValuePoint[];
  deals: Deal[];
  news: NewsItem[];
  kinds: DealKind[];
  firstDay: string;
  lastDay: string;
  burst?: Burst;
};

const DAY_MS = 86_400_000;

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

export function valuesOf(file: { items: unknown[] }): readonly ValuePoint[] {
  const items = file.items as unknown as ValuePoint[];
  for (const point of items) Object.freeze(point);
  return Object.freeze(items);
}

export let datasetId: DatasetId = "ai";
export let status: DataStatus = "draft";
export let companies: Company[] = [];
export let values: readonly ValuePoint[] = Object.freeze([]);
export let deals: Deal[] = [];
export let news: NewsItem[] = [];
export let kinds: DealKind[] = [];
export let burst: Burst | undefined = undefined;
export let LAST_DAY = "2022-11-30";

export function activateDataset(set: Dataset): void {
  datasetId = set.id;
  status = set.status;
  companies = set.companies;
  values = set.values;
  deals = set.deals;
  news = set.news;
  kinds = set.kinds;
  burst = set.burst;
  LAST_DAY = set.lastDay;
  setFirstDay(set.firstDay);
}

const KIND_COLOURS = ["investment", "cloud", "chip"] as const;

export function kindColour(kind: string): string {
  const at = kinds.findIndex((one) => one.id === kind);
  return at >= 0 ? (KIND_COLOURS[at] ?? "ink-2") : "ink-2";
}

export function pillClass(kind: string): string {
  if (kind === "science" || kind === "money") return kind;
  return kindColour(kind);
}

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
const valueIndexCache = new WeakMap<readonly ValuePoint[], Map<string, IndexedPoint[]>>();

function toIndexedPoint(point: ValuePoint): IndexedPoint {
  return {
    date: point.date,
    day: utcDay(point.date),
    value: point.value_usd_bn,
    point,
  };
}

function compareIndexedPoints(a: IndexedPoint, b: IndexedPoint): number {
  return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
}

function indexPoints(points: readonly ValuePoint[]): Map<string, IndexedPoint[]> {
  const index = new Map<string, IndexedPoint[]>();
  for (const point of points) {
    const entry = toIndexedPoint(point);
    const list = index.get(point.company);
    if (list) list.push(entry);
    else index.set(point.company, [entry]);
  }
  for (const list of index.values()) {
    list.sort(compareIndexedPoints);
  }
  return index;
}

function companyPoints(points: readonly ValuePoint[], companyId: string): IndexedPoint[] | undefined {
  if (Object.isFrozen(points)) {
    let index = valueIndexCache.get(points);
    if (index) return index.get(companyId);
    if (points.every((point) => Object.isFrozen(point))) {
      index = indexPoints(points);
      valueIndexCache.set(points, index);
      return index.get(companyId);
    }
  }
  const own: IndexedPoint[] = [];
  for (const point of points) {
    if (point.company === companyId) own.push(toIndexedPoint(point));
  }
  own.sort(compareIndexedPoints);
  return own.length > 0 ? own : undefined;
}

export function valueOn(points: readonly ValuePoint[], companyId: string, date: string): number | null {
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

export function valuePointOn(points: readonly ValuePoint[], companyId: string, date: string): ValuePoint | null {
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

export function isShown(company: Company, date: string): boolean {
  if (date < company.first_mention) return false;
  return company.ended === undefined || date <= company.ended;
}
