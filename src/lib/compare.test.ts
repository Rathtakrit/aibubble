// @ts-expect-error node:test has no types in this repo
import test from "node:test";
// @ts-expect-error node:assert has no types in this repo
import assert from "node:assert/strict";
import {
  adjustDatasetForInflation,
  cpiBaseLabel,
  cpiData,
  cpiOn,
  datasets,
  changeLine,
  comparisonLine,
  formatCompareQuery,
  formatTotal,
  growthLine,
  growthSeries,
  labelsOverlap,
  moments,
  momentOptions,
  nearestGrowthPoint,
  packedOn,
  parseCompareQuery,
  percentDifference,
  recordedDates,
  resolveSideDate,
  sideSubject,
  sideSubjects,
  topShare,
  totalOn,
} from "./compare.ts";
import type { CompareDataset } from "./compare.ts";

const source = "https://example.com/sample";
const sample: CompareDataset = {
  id: "dotcom",
  companies: ["a", "b", "c", "d", "e", "f", "group", "missing"].map((id) => ({
    id, name: id, kind: id === "group" ? "group" : "listed", first_mention: "2000-01-01", source,
  })),
  values: [
    { company: "a", date: "2000-01-03", value_usd_bn: 5 },
    { company: "a", date: "2000-01-01", value_usd_bn: 100 },
    ...["b", "c", "d", "e", "f", "group"].map((company, index) => ({
      company, date: "2000-01-02", value_usd_bn: (index + 1) * 10,
    })),
  ].map((point) => ({ ...point, what: "sample", source })),
};

test("totalOn carries records forward without borrowing future records", () => {
  assert.equal(totalOn(sample, "1999-12-31").total, 0);
  assert.equal(totalOn(sample, "2000-01-01").total, 100);
  assert.equal(totalOn(sample, "2000-01-02").total, 310);
  const later = totalOn(sample, "2001-01-01");
  assert.equal(later.total, 215);
  assert.equal(later.values.find((entry) => entry.company.id === "a")?.value, 5);
  assert.equal(later.values.some((entry) => entry.company.id === "missing"), false);
});

test("moments finds the highest carried total, and AI uses latest for peak", () => {
  assert.deepEqual(moments(sample), { start: "2000-01-01", lowest: "2000-01-01", peak: "2000-01-02", latest: "2000-01-03" });
  assert.equal(moments({ ...sample, id: "ai" }).peak, "2000-01-03");
  assert.deepEqual(moments({ ...sample, values: [] }), { start: null, lowest: null, peak: null, latest: null });
});

test("a company with a value counts before its first mention but not after its end", () => {
  const windowed: CompareDataset = {
    id: "dotcom",
    companies: [
      { id: "a", name: "a", kind: "listed", first_mention: "2000-01-02", ended: "2000-01-02", source },
      { id: "b", name: "b", kind: "listed", first_mention: "2000-01-01", source },
    ],
    values: [
      { company: "a", date: "2000-01-01", value_usd_bn: 100 },
      { company: "a", date: "2000-01-03", value_usd_bn: 90 },
      { company: "b", date: "2000-01-01", value_usd_bn: 10 },
    ].map((point) => ({ ...point, what: "sample", source })),
  };
  assert.equal(totalOn(windowed, "1999-12-31").total, 0);
  assert.equal(totalOn(windowed, "2000-01-01").total, 110);
  assert.equal(totalOn(windowed, "2000-01-02").total, 110);
  // "a" ended on 2 January and is gone from the next day, even though it has a later record.
  assert.equal(totalOn(windowed, "2000-01-03").total, 10);
  assert.equal(totalOn(windowed, "2000-01-03").values.some((entry) => entry.company.id === "a"), false);
  assert.equal(packedOn(windowed, "2000-01-03").some((circle) => circle.company.id === "a"), false);
});

test("label collisions include padding but allow separated and touching padded boxes", () => {
  const box = { x: 10, y: 20, width: 40, height: 12 };
  assert.equal(labelsOverlap(box, box), true);
  assert.equal(labelsOverlap(box, { ...box, x: 52 }), true);
  assert.equal(labelsOverlap(box, { ...box, x: 54 }), false);
  assert.equal(labelsOverlap(box, { ...box, y: 36 }), false);
  assert.equal(labelsOverlap(box, { ...box, y: 34 }), true);
  assert.equal(labelsOverlap(box, { ...box, x: 50 }, 0), false);
});

test("AI moment pills use Current for latest without a duplicate Peak", () => {
  assert.deepEqual(momentOptions("ai"), [
    { id: "start", label: "Start" },
    { id: "lowest", label: "Lowest" },
    { id: "latest", label: "Current" },
  ]);
  assert.equal(moments(datasets[0]).latest, moments(datasets[0]).peak);
  for (const id of ["dotcom", "housing"] as const) {
    assert.deepEqual(momentOptions(id).map((option) => option.label), ["Start", "Lowest", "Peak", "Latest"]);
  }
});

test("lowest includes the first recorded date and keeps the earliest tied record", () => {
  assert.equal(moments(sample).lowest, "2000-01-01");
  const tied = { ...sample, values: [
    { company: "a", date: "2000-01-01", value_usd_bn: 10 },
    { company: "a", date: "2000-01-03", value_usd_bn: 10 },
  ].map((point) => ({ ...point, what: "sample", source })) };
  assert.equal(moments(tied).lowest, "2000-01-01");
  const lower = { ...sample, values: [
    { company: "a", date: "2000-01-01", value_usd_bn: 100 },
    { company: "a", date: "2000-01-03", value_usd_bn: 5 },
  ].map((point) => ({ ...point, what: "sample", source })) };
  assert.equal(moments(lower).lowest, "2000-01-03");
  for (const dataset of datasets) {
    const dates = moments(dataset);
    assert.ok(dates.lowest! >= dates.start!);
    const minimum = totalOn(dataset, dates.lowest!).total;
    for (const date of new Set(dataset.values.map((point) => point.date))) {
      assert.ok(totalOn(dataset, date).total >= minimum);
    }
  }
});

test("sideSubject and sideSubjects format readable side names and disambiguate ties", () => {
  assert.equal(sideSubject("dotcom", { kind: "moment", moment: "peak" }), "Dot-com at Peak");
  assert.equal(sideSubject("ai", { kind: "moment", moment: "peak" }), "AI at Current");
  assert.equal(sideSubject("ai", { kind: "moment", moment: "lowest" }), "AI at Lowest");
  assert.equal(sideSubject("ai", { kind: "date", date: "2022-12-31" }, "31 Dec 2022"), "AI on 31 Dec 2022");
  assert.equal(sideSubject("dotcom", { kind: "moment", moment: "peak" }, undefined, "Microsoft"), "Microsoft at Peak");
  assert.deepEqual(sideSubjects("AI at Current", "AI at Current"), ["AI at Current (A)", "AI at Current (B)"]);
  assert.deepEqual(sideSubjects("AI at Lowest", "Dot-com at Peak"), ["AI at Lowest", "Dot-com at Peak"]);
});

test("percentage differences use B as baseline and handle falls and zero", () => {
  assert.equal(percentDifference(150, 100), 50);
  assert.equal(percentDifference(50, 100), -50);
  assert.equal(percentDifference(0, 100), -100);
  assert.equal(percentDifference(0, 0), 0);
  assert.equal(percentDifference(10, 0), null);
  assert.equal(comparisonLine(150.6, 100, "AI at Current", "Dot-com at Peak"), "AI at Current is 51% bigger than Dot-com at Peak");
  assert.equal(comparisonLine(49.4, 100, "AI at Lowest", "Dot-com at Peak"), "AI at Lowest is 51% smaller than Dot-com at Peak");
  for (const value of [99, 100, 101]) {
    assert.equal(comparisonLine(value, 100, "AI at Lowest", "Dot-com at Peak"), "AI at Lowest and Dot-com at Peak are about the same size");
  }
});

test("change mode compares each side with its own start", () => {
  assert.equal(
    changeLine({ total: 220, change: 120 }, { total: 65, change: -35 }, "AI at Current", "Dot-com at Latest"),
    "AI at Current grew 120% from its start. Dot-com at Latest fell 35% from its start.",
  );
  assert.equal(
    changeLine({ total: 65, change: -35 }, { total: 220, change: 120 }, "Dot-com at Latest", "AI at Current"),
    "Dot-com at Latest fell 35% from its start. AI at Current grew 120% from its start.",
  );
  assert.equal(
    changeLine({ total: 100, change: 0.4 }, { total: 100, change: -0.4 }, "AI at Start", "Housing at Start"),
    "AI at Start is about the same as its start. Housing at Start is about the same as its start.",
  );
  assert.equal(
    changeLine({ total: 50, change: null }, { total: 60, change: 25 }, "AI at Lowest", "Dot-com at Peak"),
    "AI at Lowest has no Start value to compare. Dot-com at Peak grew 25% from its start.",
  );
  assert.equal(changeLine({ total: 0, change: 0 }, { total: 50, change: 10 }, "AI at Lowest", "Dot-com at Peak"), "Pick at least one company for AI at Lowest");
  assert.equal(changeLine({ total: 50, change: 10 }, { total: 0, change: 0 }, "AI at Lowest", "Dot-com at Peak"), "Pick at least one company for Dot-com at Peak");
});

test("empty sides prompt for players instead of a percentage", () => {
  assert.equal(comparisonLine(0, 100, "AI at Lowest", "Dot-com at Peak"), "Pick at least one company for AI at Lowest");
  assert.equal(comparisonLine(10, 0, "AI at Lowest", "Dot-com at Peak"), "Pick at least one company for Dot-com at Peak");
  assert.equal(comparisonLine(0, 0), "Pick at least one company for A");
  assert.equal(formatTotal(0), "$0");
});

test("totals use one decimal for trillions and whole billions", () => {
  assert.equal(formatTotal(26428.48), "$26.4T");
  assert.equal(formatTotal(4431.28), "$4.4T");
  assert.equal(formatTotal(811.7), "$812B");
});

test("real snapshots have three sourced, contained frames at every moment", () => {
  for (const dataset of datasets) {
    for (const date of Object.values(moments(dataset))) {
      assert.ok(date);
      const packed = packedOn(dataset, date!);
      assert.ok(packed.length > 0);
      for (const circle of packed) {
        assert.ok(circle.point.source.startsWith("https://"));
        assert.ok(Math.hypot(circle.x - 50, circle.y - 50) + circle.r <= 46.001);
      }
    }
  }
});

test("recordedDates and resolveSideDate handle moments, AI peak, valid dates, and unknown dates", () => {
  const ai = datasets[0];
  const dates = recordedDates(ai);
  assert.equal(dates[0], "2017-12-31");
  assert.equal(dates.includes("2022-12-31"), true);
  assert.equal(resolveSideDate(ai, { kind: "moment", moment: "peak" }), moments(ai).latest);
  assert.equal(resolveSideDate(ai, { kind: "date", date: "2022-12-31" }), "2022-12-31");
  assert.equal(resolveSideDate(ai, { kind: "date", date: "2022-11-30" }), "2021-12-31");
  assert.equal(resolveSideDate(ai, { kind: "date", date: "1990-01-01" }), "2017-12-31");
});

test("growthSeries computes multiples, peak ratios, burst offsets, CAGR, and short-span guards", () => {
  const synth: CompareDataset = {
    id: "dotcom",
    burst: { date: "2002-01-01", source },
    companies: [{ id: "a", name: "A", kind: "listed", first_mention: "2000-01-01", source }],
    values: [
      { company: "a", date: "2000-01-01", value_usd_bn: 100 },
      { company: "a", date: "2000-02-01", value_usd_bn: 150 },
      { company: "a", date: "2001-01-01", value_usd_bn: 200 },
      { company: "a", date: "2003-01-01", value_usd_bn: 400 },
      { company: "a", date: "2004-01-01", value_usd_bn: 200 },
    ].map((point) => ({ ...point, what: "sample", source })),
  };
  const fourX = growthSeries(synth, "2003-01-01");
  assert.equal(fourX.multiple, 4);
  assert.equal(fourX.peakDate, "2003-01-01");
  assert.equal(fourX.chosen?.pctOfPeak, 100);
  assert.ok(Math.abs((fourX.cagrPct ?? 0) - 58.74) < 0.2);
  assert.ok(Math.abs((fourX.doublingYears ?? 0) - 1.5) < 0.05);
  assert.ok((fourX.burstYearsFromStart ?? 0) > 1.99 && (fourX.burstYearsFromStart ?? 0) < 2.01);
  assert.ok((fourX.burstYearsFromPeak ?? 0) < -0.99 && (fourX.burstYearsFromPeak ?? 0) > -1.01);

  const shortSpan = growthSeries(synth, "2000-02-01");
  assert.equal(shortSpan.multiple, 1.5);
  assert.equal(shortSpan.cagrPct, null);
  assert.equal(shortSpan.doublingYears, null);

  const zeroStart: CompareDataset = {
    id: "ai",
    companies: [{ id: "late", name: "Late", kind: "private", first_mention: "2022-01-01", source }],
    values: [{ company: "late", date: "2022-01-01", value_usd_bn: 50, what: "sample", source }],
  };
  const late = growthSeries(zeroStart, "2022-01-01", ["2020-01-01", "2022-01-01"]);
  assert.equal(late.multiple, null);
  assert.equal(late.cagrPct, null);
  assert.equal(late.points[0].total, 0);
  assert.equal(late.points[1].pctOfPeak, 100);
});

test("real datasets preserve burst order relative to peak and accurate growthLine phrasing", () => {
  const [ai, dotcom, housing] = datasets;
  const aiLatest = growthSeries(ai, moments(ai).latest!);
  const dotcomPeak = growthSeries(dotcom, moments(dotcom).peak!);
  const housingPeak = growthSeries(housing, moments(housing).peak!);

  assert.equal(aiLatest.burstDate, null);
  assert.ok((dotcomPeak.burstYearsFromPeak ?? 0) < 0, "Dot-com burst happened before its Oct 2000 total peak");
  assert.ok((housingPeak.burstYearsFromPeak ?? 0) > 0, "Housing burst happened after its Feb 2007 total peak");

  assert.match(growthLine(aiLatest, dotcomPeak, "AI at Current", "Dot-com at Peak"), /^AI at Current grew \d+% a year on average\. Dot-com at Peak grew \d+% a year on average\.$/);
  const aiStart = growthSeries(ai, moments(ai).start!);
  assert.equal(growthLine(aiStart, housingPeak, "AI at Start", "Housing at Peak"), "AI at Start is at its start. Housing at Peak grew 13% a year on average.");

  const empty = growthSeries({ ...ai, companies: [] }, moments(ai).latest!);
  assert.equal(growthLine(empty, dotcomPeak, "AI at Current", "Dot-com at Peak"), "Pick at least one company for AI at Current");
  assert.equal(growthLine(aiLatest, empty, "AI at Current", "Dot-com at Peak"), "Pick at least one company for Dot-com at Peak");
});

test("topShare and nearestGrowthPoint compute concentration and closest x point", () => {
  assert.equal(topShare([{ value: 50 }, { value: 30 }, { value: 20 }]), null);
  assert.equal(topShare([{ value: 10 }, { value: 60 }, { value: 15 }, { value: 15 }]), 90);
  const series = growthSeries(datasets[2], moments(datasets[2]).peak!).points;
  const closest = nearestGrowthPoint(series, 0, (point) => point.yearsFromPeak);
  assert.equal(closest?.date, moments(datasets[2]).peak);
  assert.equal(nearestGrowthPoint([], 0, () => 0), null);
});

test("parseCompareQuery and formatCompareQuery round-trip cleanly and reject invalid inputs", () => {
  const parsed = parseCompareQuery("?a=ai:2022-12-31&b=housing:peak&m=growth&g=peak&pa=nvidia,microsoft");
  assert.deepEqual(parsed, {
    sides: [
      { dataset: "ai", pick: { kind: "date", date: "2022-12-31" }, players: ["nvidia", "microsoft"] },
      { dataset: "housing", pick: { kind: "moment", moment: "peak" } },
    ],
    measure: "growth",
    growthView: "peak",
  });
  assert.equal(
    formatCompareQuery(
      {
        sides: parsed!.sides!,
        measure: "growth",
        growthView: "peak",
        inflation: false,
      },
      false,
    ),
    "?a=ai:2022-12-31&b=housing:peak&m=growth&g=peak&pa=nvidia,microsoft",
  );
  assert.equal(
    formatCompareQuery(
      {
        sides: [
          { dataset: "ai", pick: { kind: "moment", moment: "lowest" } },
          { dataset: "dotcom", pick: { kind: "moment", moment: "peak" } },
        ],
        measure: "size",
        growthView: "indexed",
        inflation: false,
      },
      true,
    ),
    "",
  );
  assert.deepEqual(parseCompareQuery("?a=ai:latest&i=1"), {
    sides: [
      { dataset: "ai", pick: { kind: "moment", moment: "latest" } },
      { dataset: "dotcom", pick: { kind: "moment", moment: "peak" } },
    ],
    inflation: true,
  });
  assert.equal(parseCompareQuery("?i=0")?.inflation, false);
  assert.equal(parseCompareQuery("?i=evil"), null);
  assert.equal(
    formatCompareQuery(
      {
        sides: [
          { dataset: "ai", pick: { kind: "moment", moment: "lowest" } },
          { dataset: "dotcom", pick: { kind: "moment", moment: "peak" } },
        ],
        measure: "size",
        growthView: "indexed",
        inflation: true,
      },
      false,
    ),
    "?a=ai:lowest&b=dotcom:peak&m=size&i=1",
  );
  assert.equal(parseCompareQuery("?a=evil:hack&b=dotcom:1800-01-01&m=bogus&g=nope"), null);
  const badPlayers = parseCompareQuery("?a=ai:latest&pa=../../etc");
  assert.deepEqual(badPlayers, {
    sides: [
      { dataset: "ai", pick: { kind: "moment", moment: "latest" } },
      { dataset: "dotcom", pick: { kind: "moment", moment: "peak" } },
    ],
  });
});

test("cpiOn, cpiBaseLabel, and adjustDatasetForInflation scale past values without mutating source data", () => {
  assert.equal(cpiBaseLabel(), "Oct 2026");
  assert.equal(cpiOn("1995-01-01"), 150.3);
  assert.equal(cpiOn("1990-01-01"), cpiData.items[0].value);
  assert.equal(cpiOn("2025-10-02"), cpiOn("2025-09-01"));
  assert.equal(cpiOn("2026-11-14"), cpiOn(cpiData.base_date));

  const dotcom = datasets[1];
  const beforePeak = totalOn(dotcom, moments(dotcom).peak!).total;
  const adjusted = adjustDatasetForInflation(dotcom);
  assert.equal(totalOn(dotcom, moments(dotcom).peak!).total, beforePeak);

  const realPeak = totalOn(adjusted, moments(dotcom).peak!).total;
  assert.ok(realPeak > 8500 && realPeak < 9000, `Expected Dot-com real peak ~$8.8T, got ${realPeak}`);
  assert.deepEqual(moments(adjusted), moments(dotcom));

  const nomGrowth = growthSeries(dotcom, moments(dotcom).peak!);
  const realGrowth = growthSeries(adjusted, moments(dotcom).peak!);
  assert.ok((realGrowth.cagrPct ?? 0) < (nomGrowth.cagrPct ?? 0));
});
