import aiCompanies from "../../data/companies.json" with { type: "json" };
import aiValues from "../../data/values.json" with { type: "json" };
import cpiJson from "../../data/cpi.json" with { type: "json" };
import dotcomCompanies from "../../data/past/dotcom/companies.json" with { type: "json" };
import dotcomMeta from "../../data/past/dotcom/meta.json" with { type: "json" };
import dotcomValues from "../../data/past/dotcom/values.json" with { type: "json" };
import housingCompanies from "../../data/past/housing/companies.json" with { type: "json" };
import housingMeta from "../../data/past/housing/meta.json" with { type: "json" };
import housingValues from "../../data/past/housing/values.json" with { type: "json" };
import type { Burst, Company, DatasetId, ValuePoint } from "./data-state.ts";
import { dayLayouts, formatValue } from "./layout.ts";
import { FIRST_DAY } from "./timeline.ts";

export type CompareDataset = { id: DatasetId; companies: Company[]; values: readonly ValuePoint[]; burst?: Burst };
export type Moment = "peak" | "start" | "lowest" | "latest";
export type Measure = "size" | "change" | "growth";
export type GrowthView = "indexed" | "dollars" | "peak";
export type SidePick = { kind: "moment"; moment: Moment } | { kind: "date"; date: string };

export type GrowthPoint = {
  date: string;
  total: number;
  count: number;
  yearsFromStart: number;
  yearsFromPeak: number;
  multiple: number | null;
  pctOfPeak: number | null;
};

export type GrowthSeries = {
  points: GrowthPoint[];
  startDate: string | null;
  peakDate: string | null;
  burstDate: string | null;
  burstSource: string | null;
  burstYearsFromStart: number | null;
  burstYearsFromPeak: number | null;
  chosen: GrowthPoint | null;
  multiple: number | null;
  elapsedYears: number;
  cagrPct: number | null;
  doublingYears: number | null;
};

export type CpiPoint = { readonly date: string; readonly value: number };
export type CpiSeries = {
  readonly series: string;
  readonly title: string;
  readonly source: string;
  readonly base_date: string;
  readonly items: readonly CpiPoint[];
};
export type CompareQuerySide = { dataset: DatasetId; pick: SidePick; players?: string[] };
export type CompareQueryState = {
  sides: [CompareQuerySide, CompareQuerySide];
  measure: Measure;
  growthView: GrowthView;
  inflation: boolean;
};

export const cpiData: CpiSeries = cpiJson as CpiSeries;

export const datasets: CompareDataset[] = [
  { id: "ai", companies: aiCompanies.items as Company[], values: aiValues.items as ValuePoint[] },
  { id: "dotcom", companies: dotcomCompanies.items as Company[], values: dotcomValues.items as ValuePoint[], burst: dotcomMeta.burst as Burst },
  { id: "housing", companies: housingCompanies.items as Company[], values: housingValues.items as ValuePoint[], burst: housingMeta.burst as Burst },
];

const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365.25;
const VALID_MOMENTS = new Set<string>(["start", "lowest", "peak", "latest"]);
const VALID_MEASURES = new Set<string>(["size", "change", "growth"]);
const VALID_GROWTH_VIEWS = new Set<string>(["indexed", "dollars", "peak"]);

function utcDay(date: string): number {
  return Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10)),
  ) / DAY_MS;
}

function yearsBetween(from: string, to: string): number {
  return (utcDay(to) - utcDay(from)) / DAYS_PER_YEAR;
}

export function cpiOn(date: string, cpi: CpiSeries = cpiData): number {
  let found = cpi.items[0];
  for (const point of cpi.items) {
    if (point.date <= date) found = point;
    else break;
  }
  return found.value;
}

const monthYearFormat = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function cpiBaseLabel(cpi: CpiSeries = cpiData): string {
  return monthYearFormat.format(new Date(`${cpi.base_date}T00:00:00Z`));
}

export function adjustDatasetForInflation(dataset: CompareDataset, cpi: CpiSeries = cpiData): CompareDataset {
  const baseValue = cpiOn(cpi.base_date, cpi);
  return {
    ...dataset,
    values: dataset.values.map((point) => ({
      ...point,
      value_usd_bn: point.value_usd_bn * (baseValue / cpiOn(point.date, cpi)),
    })),
  };
}

export function recordedDates(dataset: CompareDataset): string[] {
  const ids = new Set(dataset.companies.map((company) => company.id));
  return [...new Set(dataset.values.filter((point) => ids.has(point.company)).map((point) => point.date))].sort();
}

export function momentOptions(id: DatasetId): { id: Moment; label: string }[] {
  return [
    { id: "start", label: "Start" },
    { id: "lowest", label: "Lowest" },
    ...(id === "ai"
      ? [{ id: "latest" as const, label: "Current" }]
      : [{ id: "peak" as const, label: "Peak" }, { id: "latest" as const, label: "Latest" }]),
  ];
}

export function totalOn(dataset: CompareDataset, date: string) {
  const latest = new Map<string, ValuePoint>();
  for (const point of dataset.values) {
    if (point.date > date) continue;
    const previous = latest.get(point.company);
    if (!previous || previous.date <= point.date) latest.set(point.company, point);
  }
  // Compare shows real market size, so companies drop out only after they end.
  const values = dataset.companies.flatMap((company) => {
    if (company.ended && date > company.ended) return [];
    const point = latest.get(company.id);
    return point ? [{ company, value: point.value_usd_bn, point }] : [];
  });
  return { values, total: values.reduce((sum, entry) => sum + entry.value, 0) };
}

export function moments(dataset: CompareDataset): Record<Moment, string | null> {
  const dates = recordedDates(dataset);
  const start = dates[0] ?? null;
  const latest = dates.at(-1) ?? null;
  let peak = start;
  let highest = -Infinity;
  let lowest: string | null = null;
  let smallest = Infinity;
  for (const date of dates) {
    const total = totalOn(dataset, date).total;
    if (total > highest) { highest = total; peak = date; }
    if (total < smallest) { smallest = total; lowest = date; }
  }
  return { start, lowest, peak: dataset.id === "ai" ? latest : peak, latest };
}

export function resolveSideDate(dataset: CompareDataset, pick: SidePick): string | null {
  if (pick.kind === "moment") {
    const key: Moment = dataset.id === "ai" && pick.moment === "peak" ? "latest" : pick.moment;
    const resolved = moments(dataset);
    return resolved[key] ?? resolved.start;
  }
  const dates = recordedDates(dataset);
  if (dates.length === 0) return null;
  if (dates.includes(pick.date)) return pick.date;
  let fallback = dates[0];
  for (const date of dates) {
    if (date <= pick.date) fallback = date;
  }
  return fallback;
}

export function growthSeries(dataset: CompareDataset, chosenDate: string, allDates?: readonly string[]): GrowthSeries {
  const dates = allDates ? [...allDates] : recordedDates(dataset);
  if (dates.length === 0) {
    return {
      points: [],
      startDate: null,
      peakDate: null,
      burstDate: dataset.burst?.date ?? null,
      burstSource: dataset.burst?.source ?? null,
      burstYearsFromStart: null,
      burstYearsFromPeak: null,
      chosen: null,
      multiple: null,
      elapsedYears: 0,
      cagrPct: null,
      doublingYears: null,
    };
  }
  const raw = dates.map((date) => {
    const snapshot = totalOn(dataset, date);
    return { date, total: snapshot.total, count: snapshot.values.length };
  });
  const startDate = dates[0];
  const startTotal = raw[0].total;
  let peakEntry = raw[raw.length - 1];
  if (dataset.id !== "ai") {
    peakEntry = raw[0];
    for (const entry of raw) {
      if (entry.total > peakEntry.total) peakEntry = entry;
    }
  }
  const peakDate = peakEntry.date;
  const peakTotal = peakEntry.total;
  const points: GrowthPoint[] = raw.map((entry) => ({
    date: entry.date,
    total: entry.total,
    count: entry.count,
    yearsFromStart: yearsBetween(startDate, entry.date),
    yearsFromPeak: yearsBetween(peakDate, entry.date),
    multiple: startTotal > 0 ? entry.total / startTotal : null,
    pctOfPeak: peakTotal > 0 ? (entry.total / peakTotal) * 100 : null,
  }));
  let chosen = points[0];
  for (const point of points) {
    if (point.date <= chosenDate) chosen = point;
  }
  const elapsedYears = yearsBetween(startDate, chosen.date);
  const multiple = startTotal > 0 ? chosen.total / startTotal : null;
  const cagrPct = startTotal > 0 && chosen.total > 0 && elapsedYears >= 0.25
    ? (Math.pow(chosen.total / startTotal, 1 / elapsedYears) - 1) * 100
    : null;
  const doublingYears = cagrPct !== null && cagrPct > 0.01
    ? Math.log(2) / Math.log(1 + cagrPct / 100)
    : null;
  const burstDate = dataset.burst?.date ?? null;
  const burstSource = dataset.burst?.source ?? null;
  return {
    points,
    startDate,
    peakDate,
    burstDate,
    burstSource,
    burstYearsFromStart: burstDate ? yearsBetween(startDate, burstDate) : null,
    burstYearsFromPeak: burstDate ? yearsBetween(peakDate, burstDate) : null,
    chosen,
    multiple,
    elapsedYears,
    cagrPct,
    doublingYears,
  };
}

export const BUBBLE_NAMES: Record<DatasetId, string> = {
  ai: "AI",
  dotcom: "Dot-com",
  housing: "Housing",
};

const MOMENT_WORDS: Record<Moment, string> = {
  start: "Start",
  lowest: "Lowest",
  peak: "Peak",
  latest: "Latest",
};

export function sideSubject(
  datasetId: DatasetId,
  pick: SidePick,
  dateLabel?: string,
  singleCompany?: string,
): string {
  const subject = singleCompany ?? BUBBLE_NAMES[datasetId];
  if (pick.kind === "date") return `${subject} on ${dateLabel ?? pick.date}`;
  const momentWord = datasetId === "ai" && (pick.moment === "peak" || pick.moment === "latest")
    ? "Current"
    : MOMENT_WORDS[pick.moment];
  return `${subject} at ${momentWord}`;
}

export function sideSubjects(aLabel: string, bLabel: string): [string, string] {
  return aLabel === bLabel ? [`${aLabel} (A)`, `${bLabel} (B)`] : [aLabel, bLabel];
}

function growthPart(sideLabel: string, series: GrowthSeries): string {
  if (series.multiple === null || !series.chosen) return `${sideLabel} has no recorded Start total`;
  if (series.elapsedYears === 0) return `${sideLabel} is at its start`;
  if (series.cagrPct === null) {
    const pct = (series.multiple - 1) * 100;
    if (Math.abs(pct) <= 1) return `${sideLabel} stayed flat from its start`;
    return `${sideLabel} ${pct > 0 ? "grew" : "fell"} ${Math.round(Math.abs(pct))}% from its start`;
  }
  if (Math.abs(series.cagrPct) < 0.5) return `${sideLabel} stayed flat per year on average`;
  return `${sideLabel} ${series.cagrPct > 0 ? "grew" : "fell"} ${Math.round(Math.abs(series.cagrPct))}% a year on average`;
}

export function growthLine(a: GrowthSeries, b: GrowthSeries, labelA = "A", labelB = "B"): string {
  if (!a.chosen || a.chosen.total === 0) return `Pick at least one company for ${labelA}`;
  if (!b.chosen || b.chosen.total === 0) return `Pick at least one company for ${labelB}`;
  return `${growthPart(labelA, a)}. ${growthPart(labelB, b)}.`;
}

export function topShare(values: readonly { value: number }[], count = 3): number | null {
  if (values.length <= count) return null;
  const total = values.reduce((sum, entry) => sum + entry.value, 0);
  if (total <= 0) return null;
  const topSum = [...values].sort((a, b) => b.value - a.value).slice(0, count).reduce((sum, entry) => sum + entry.value, 0);
  return Math.round((topSum / total) * 100);
}

export function nearestGrowthPoint(
  points: readonly GrowthPoint[],
  targetX: number,
  xOf: (point: GrowthPoint) => number,
): GrowthPoint | null {
  if (points.length === 0) return null;
  let best = points[0];
  let bestDistance = Math.abs(xOf(best) - targetX);
  for (let i = 1; i < points.length; i += 1) {
    const distance = Math.abs(xOf(points[i]) - targetX);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = points[i];
    }
  }
  return best;
}

function defaultQuerySide(index: 0 | 1): CompareQuerySide {
  return index === 0
    ? { dataset: "ai", pick: { kind: "moment", moment: "lowest" } }
    : { dataset: "dotcom", pick: { kind: "moment", moment: "peak" } };
}

function parseSideParam(raw: string | null): CompareQuerySide | null {
  if (!raw) return null;
  const colon = raw.indexOf(":");
  if (colon <= 0 || raw.indexOf(":", colon + 1) !== -1) return null;
  const datasetId = raw.slice(0, colon);
  const target = raw.slice(colon + 1);
  const dataset = datasets.find((one) => one.id === datasetId);
  if (!dataset || !target) return null;
  if (VALID_MOMENTS.has(target)) {
    const moment: Moment = dataset.id === "ai" && target === "peak" ? "latest" : (target as Moment);
    return { dataset: dataset.id, pick: { kind: "moment", moment } };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(target) && recordedDates(dataset).includes(target)) {
    return { dataset: dataset.id, pick: { kind: "date", date: target } };
  }
  return null;
}

function parsePlayersParam(raw: string | null, datasetId: DatasetId): string[] | undefined {
  if (raw === null) return undefined;
  const dataset = datasets.find((one) => one.id === datasetId);
  if (!dataset) return undefined;
  if (raw === "") return [];
  const validIds = new Set(dataset.companies.map((company) => company.id));
  const items = raw.split(",");
  if (items.some((id) => !validIds.has(id))) return undefined;
  return [...new Set(items)];
}

export function parseCompareQuery(search: string): Partial<CompareQueryState> | null {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return null;
  }
  const sideA = parseSideParam(params.get("a"));
  const sideB = parseSideParam(params.get("b"));
  const rawMeasure = params.get("m");
  const measure = rawMeasure && VALID_MEASURES.has(rawMeasure) ? (rawMeasure as Measure) : undefined;
  const rawGrowthView = params.get("g");
  const growthView = rawGrowthView && VALID_GROWTH_VIEWS.has(rawGrowthView) ? (rawGrowthView as GrowthView) : undefined;
  const rawInflation = params.get("i");
  const inflation = rawInflation === "1" ? true : rawInflation === "0" ? false : undefined;

  const baseA = sideA ?? defaultQuerySide(0);
  const baseB = sideB ?? defaultQuerySide(1);
  const playersA = parsePlayersParam(params.get("pa"), baseA.dataset);
  const playersB = parsePlayersParam(params.get("pb"), baseB.dataset);
  const hasSides = Boolean(sideA || sideB || playersA !== undefined || playersB !== undefined);

  const out: Partial<CompareQueryState> = {};
  if (hasSides) {
    out.sides = [
      playersA !== undefined ? { ...baseA, players: playersA } : baseA,
      playersB !== undefined ? { ...baseB, players: playersB } : baseB,
    ];
  }
  if (measure) out.measure = measure;
  if (growthView) out.growthView = growthView;
  if (inflation !== undefined) out.inflation = inflation;
  return Object.keys(out).length > 0 ? out : null;
}

function formatSideParam(side: CompareQuerySide): string {
  return `${side.dataset}:${side.pick.kind === "moment" ? side.pick.moment : side.pick.date}`;
}

export function formatCompareQuery(state: CompareQueryState, isDefault: boolean): string {
  if (isDefault) return "";
  const parts = [
    `a=${formatSideParam(state.sides[0])}`,
    `b=${formatSideParam(state.sides[1])}`,
    `m=${state.measure}`,
  ];
  if (state.measure === "growth" && state.growthView !== "indexed") {
    parts.push(`g=${state.growthView}`);
  }
  if (state.inflation) {
    parts.push("i=1");
  }
  if (state.sides[0].players !== undefined) {
    parts.push(`pa=${state.sides[0].players.map((id) => encodeURIComponent(id)).join(",")}`);
  }
  if (state.sides[1].players !== undefined) {
    parts.push(`pb=${state.sides[1].players.map((id) => encodeURIComponent(id)).join(",")}`);
  }
  return `?${parts.join("&")}`;
}

export type LabelBox = { x: number; y: number; width: number; height: number };

export function labelsOverlap(a: LabelBox, b: LabelBox, gap = 4): boolean {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x
    && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}

// A zero baseline has no finite percentage change.
export function percentDifference(a: number, b: number): number | null {
  return b === 0 ? (a === 0 ? 0 : null) : (a - b) / b * 100;
}

export function comparisonLine(a: number, b: number, labelA = "A", labelB = "B"): string {
  if (a === 0) return `Pick at least one company for ${labelA}`;
  if (b === 0) return `Pick at least one company for ${labelB}`;
  const percent = percentDifference(a, b)!;
  if (Math.abs(percent) <= 1) return `${labelA} and ${labelB} are about the same size`;
  return `${labelA} is ${Math.round(Math.abs(percent))}% ${percent > 0 ? "bigger" : "smaller"} than ${labelB}`;
}

type SideChange = { total: number; change: number | null };

function changePart(sideLabel: string, change: number | null): string {
  if (change === null) return `${sideLabel} has no Start value to compare`;
  if (Math.abs(change) <= 1) return `${sideLabel} is about the same as its start`;
  const percent = Math.round(Math.abs(change));
  return change > 0 ? `${sideLabel} grew ${percent}% from its start` : `${sideLabel} fell ${percent}% from its start`;
}

export function changeLine(a: SideChange, b: SideChange, labelA = "A", labelB = "B"): string {
  if (a.total === 0) return `Pick at least one company for ${labelA}`;
  if (b.total === 0) return `Pick at least one company for ${labelB}`;
  return `${changePart(labelA, a.change)}. ${changePart(labelB, b.change)}.`;
}

export function formatTotal(value: number): string {
  if (value === 0) return "$0";
  return formatValue(value >= 1000 ? value : Math.round(value));
}

// Pack a single carried-record snapshot, not the interpolated timeline. The artificial
// day and lifetimes are local copies, so Compare never changes the site's active dataset.
export function packedOn(dataset: CompareDataset, date: string) {
  const snapshot = totalOn(dataset, date).values.filter((entry) => entry.value > 0);
  // The whole snapshot is laid out on one artificial day, so every company in it starts there.
  const companies = snapshot.map(({ company }) => ({ ...company, first_mention: FIRST_DAY, ended: undefined }));
  const values = snapshot.map(({ point }) => ({ ...point, date: FIRST_DAY }));
  const layout = dayLayouts(companies, values, [], FIRST_DAY);
  const placed = layout.days.get(FIRST_DAY)!;
  return snapshot.map((entry) => ({ ...entry, ...placed.get(entry.company.id)! }));
}
