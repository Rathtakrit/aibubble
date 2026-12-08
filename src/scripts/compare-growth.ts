import { formatTotal, labelsOverlap, nearestGrowthPoint, sideSubjects } from "../lib/compare.ts";
import type { GrowthPoint, GrowthSeries, GrowthView, LabelBox } from "../lib/compare.ts";
import type { DatasetId } from "../lib/data-state.ts";
import { dayLabel } from "../lib/timeline.ts";

export type GrowthChartOptions = {
  svg: SVGSVGElement;
  readout: HTMLElement;
  names: Record<DatasetId, string>;
  series: [GrowthSeries, GrowthSeries];
  datasets: [DatasetId, DatasetId];
  view: GrowthView;
  drawingWidth: number;
  animate?: boolean;
  entering?: boolean;
};

type PlotState = {
  options: GrowthChartOptions;
  xMin: number;
  xMax: number;
  yMax: number;
  plot: { left: number; right: number; top: number; bottom: number };
  xKey: "yearsFromStart" | "yearsFromPeak";
  yKey: "multiple" | "total" | "pctOfPeak";
  scrubX: number | null;
  steps: number[];
  scrubLayer: SVGGElement;
  animFrame: number;
  curveKey: string;
  chosenPos: [{ cx: number; cy: number } | null, { cx: number; cy: number } | null];
};

const SVG_NS = "http://www.w3.org/2000/svg";
const plotStates = new WeakMap<SVGSVGElement, PlotState>();
const wiredSvgs = new WeakSet<SVGSVGElement>();

export function cancelGrowthAnimation(svg: SVGSVGElement): void {
  const state = plotStates.get(svg);
  if (!state?.animFrame) return;
  cancelAnimationFrame(state.animFrame);
  state.animFrame = 0;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, String(value));
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

function niceStep(maxValue: number, targetTicks: number): number {
  const safe = Math.max(maxValue, 1);
  const raw = safe / targetTicks;
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const mult of [1, 2, 2.5, 5, 10]) {
    if (mult * power >= raw) return mult * power;
  }
  return 10 * power;
}

function formatMultiple(value: number): string {
  if (value >= 10 || Math.abs(value - Math.round(value)) < 0.05) return `${Math.round(value)}x`;
  return `${value.toFixed(1)}x`;
}

function pxOf(value: number, xMin: number, xMax: number, left: number, right: number): number {
  const span = Math.max(1e-6, xMax - xMin);
  return left + ((value - xMin) / span) * (right - left);
}

function pyOf(value: number, yMax: number, top: number, bottom: number): number {
  const clamped = Math.max(0, Math.min(yMax, value));
  return bottom - (clamped / Math.max(1e-6, yMax)) * (bottom - top);
}

function addSummarySpan(parent: HTMLElement, sideLabel: string, detail: string, colorVar: string): void {
  const item = document.createElement("span");
  const badge = document.createElement("strong");
  badge.style.color = colorVar;
  badge.textContent = `${sideLabel}:`;
  item.append(badge, " ", detail);
  parent.append(item);
}

function restingSummaryText(series: GrowthSeries): string {
  if (!series.chosen || series.chosen.total === 0) return "No company selected";
  if (series.elapsedYears === 0) return `Start (${formatTotal(series.chosen.total)})`;
  if (series.multiple === null) return `${formatTotal(series.chosen.total)} on ${dayLabel(series.chosen.date)}`;
  const mult = `${series.multiple.toFixed(1)}x in ${series.elapsedYears.toFixed(1)}y`;
  if (series.doublingYears !== null) return `${mult} (doubles ~${series.doublingYears.toFixed(1)}y)`;
  return mult;
}

function scrubPointText(point: GrowthPoint, view: GrowthView): string {
  const head = `${dayLabel(point.date)} · ${formatTotal(point.total)}`;
  if (view === "peak") {
    return point.pctOfPeak === null ? head : `${head} (${Math.round(point.pctOfPeak)}% of peak)`;
  }
  return point.multiple === null ? head : `${head} (${point.multiple.toFixed(1)}x)`;
}

function paintScrub(state: PlotState): void {
  const { options, xMin, xMax, yMax, plot, xKey, yKey, scrubX, scrubLayer } = state;
  const { readout, series, names, datasets } = options;
  const sideLabels = sideSubjects(names[datasets[0]], names[datasets[1]]);
  scrubLayer.replaceChildren();
  readout.replaceChildren();

  if (scrubX === null) {
    addSummarySpan(readout, sideLabels[0], restingSummaryText(series[0]), "var(--a)");
    addSummarySpan(readout, sideLabels[1], restingSummaryText(series[1]), "var(--b-text)");
    return;
  }

  const xValue = xMin + ((scrubX - plot.left) / Math.max(1, plot.right - plot.left)) * (xMax - xMin);
  scrubLayer.append(svgEl("line", {
    x1: scrubX,
    y1: plot.top,
    x2: scrubX,
    y2: plot.bottom,
    stroke: "var(--ink)",
    "stroke-opacity": 0.45,
    "stroke-width": 1.25,
  }));

  series.forEach((one, index) => {
    const color = index === 0 ? "var(--a)" : "var(--b)";
    const textColor = index === 0 ? "var(--a)" : "var(--b-text)";
    const valid = one.points.filter((point) => point[yKey] !== null);
    const point = nearestGrowthPoint(valid, xValue, (entry) => entry[xKey]);
    if (!point) {
      addSummarySpan(readout, sideLabels[index], "No data", textColor);
      return;
    }
    const yVal = point[yKey]!;
    scrubLayer.append(svgEl("circle", {
      cx: pxOf(point[xKey], xMin, xMax, plot.left, plot.right),
      cy: pyOf(yVal, yMax, plot.top, plot.bottom),
      r: 4.5,
      fill: color,
    }));
    addSummarySpan(readout, sideLabels[index], scrubPointText(point, options.view), textColor);
  });
}

function wireInteractions(svg: SVGSVGElement): void {
  if (wiredSvgs.has(svg)) return;
  wiredSvgs.add(svg);

  const updateFromClientX = (clientX: number) => {
    const state = plotStates.get(svg);
    if (!state) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawX = ((clientX - rect.left) / rect.width) * 620;
    state.scrubX = Math.max(state.plot.left, Math.min(state.plot.right, rawX));
    paintScrub(state);
  };

  svg.addEventListener("pointermove", (event) => updateFromClientX(event.clientX));
  svg.addEventListener("pointerdown", (event) => updateFromClientX(event.clientX));
  svg.addEventListener("pointerleave", () => {
    const state = plotStates.get(svg);
    if (!state || state.scrubX === null) return;
    state.scrubX = null;
    paintScrub(state);
  });
  svg.addEventListener("keydown", (event) => {
    const state = plotStates.get(svg);
    if (!state || state.steps.length === 0) return;
    if (event.key === "Escape") {
      if (state.scrubX !== null) {
        state.scrubX = null;
        paintScrub(state);
      }
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const { steps, xMin, xMax, plot } = state;
    const currentVal = state.scrubX === null
      ? null
      : xMin + ((state.scrubX - plot.left) / Math.max(1, plot.right - plot.left)) * (xMax - xMin);
    let nextIdx = event.key === "ArrowRight" ? 0 : steps.length - 1;
    if (currentVal !== null) {
      const closestIdx = steps.reduce((best, value, idx) =>
        Math.abs(value - currentVal) < Math.abs(steps[best] - currentVal) ? idx : best, 0);
      nextIdx = Math.max(0, Math.min(steps.length - 1, closestIdx + (event.key === "ArrowRight" ? 1 : -1)));
    }
    state.scrubX = pxOf(steps[nextIdx], xMin, xMax, plot.left, plot.right);
    paintScrub(state);
  });
}

function buildLinePath(
  points: readonly GrowthPoint[],
  xKey: "yearsFromStart" | "yearsFromPeak",
  yKey: "multiple" | "total" | "pctOfPeak",
  px: (x: number) => number,
  py: (y: number) => number,
): string {
  const parts: string[] = [];
  let penDown = false;
  for (const point of points) {
    const val = point[yKey];
    if (val === null) {
      penDown = false;
      continue;
    }
    parts.push(`${penDown ? "L" : "M"}${px(point[xKey]).toFixed(1)},${py(val).toFixed(1)}`);
    penDown = true;
  }
  return parts.join(" ");
}

export function renderGrowthChart(options: GrowthChartOptions): void {
  const { svg, readout, names, series, datasets, view, drawingWidth } = options;
  wireInteractions(svg);
  const existing = plotStates.get(svg);
  cancelGrowthAnimation(svg);
  svg.replaceChildren();

  const unitsPerPixel = 620 / Math.max(280, drawingWidth);
  const axisFont = Math.min(18, Math.max(12, 10.5 * unitsPerPixel));
  const labelFont = Math.min(18.5, Math.max(12.5, 11 * unitsPerPixel));
  const compact = drawingWidth < 460;
  const plot = {
    left: Math.round(58 * Math.min(1.38, Math.max(1, unitsPerPixel * 0.8))),
    right: 604,
    top: 34,
    bottom: 344,
  };

  const xKey = view === "peak" ? "yearsFromPeak" : "yearsFromStart";
  const yKey = view === "indexed" ? "multiple" : view === "dollars" ? "total" : "pctOfPeak";
  const allPoints = [...series[0].points, ...series[1].points];

  let xMin = 0;
  let xMax = 1;
  if (allPoints.length > 0) {
    if (view === "peak") {
      xMin = Math.floor(Math.min(-1, ...allPoints.map((point) => point.yearsFromPeak)));
      xMax = Math.ceil(Math.max(0.5, ...allPoints.map((point) => point.yearsFromPeak)));
    } else {
      xMax = Math.max(1, Math.ceil(Math.max(1, ...allPoints.map((point) => point.yearsFromStart)) * 2) / 2);
    }
  }

  const numericYs = allPoints.map((point) => point[yKey]).filter((val): val is number => val !== null);
  const rawYMax = view === "peak" ? 100 : Math.max(view === "indexed" ? 2 : 1, ...numericYs);
  const yStep = view === "peak" ? 25 : niceStep(rawYMax, 4);
  const yMax = view === "peak" ? 100 : Math.ceil(rawYMax / yStep) * yStep;

  const px = (x: number) => pxOf(x, xMin, xMax, plot.left, plot.right);
  const py = (y: number) => pyOf(y, yMax, plot.top, plot.bottom);

  for (let val = 0; val <= yMax + 0.001; val += yStep) {
    const yy = py(val);
    svg.append(svgEl("line", {
      x1: plot.left,
      y1: yy,
      x2: plot.right,
      y2: yy,
      stroke: val === 0 ? "var(--ink)" : "var(--rule)",
      "stroke-opacity": val === 0 ? 1 : 0.65,
      "stroke-width": 1,
    }));
    const labelText = view === "indexed"
      ? formatMultiple(val)
      : view === "dollars"
      ? formatTotal(val)
      : `${Math.round(val)}%`;
    svg.append(svgEl("text", {
      x: plot.left - 8,
      y: yy,
      "text-anchor": "end",
      "dominant-baseline": "middle",
      fill: "var(--ink-2)",
      "font-size": axisFont,
    }, labelText));
  }

  if (view === "indexed" && yMax > 1) {
    svg.append(svgEl("line", {
      x1: plot.left,
      y1: py(1),
      x2: plot.right,
      y2: py(1),
      stroke: "var(--ink-2)",
      "stroke-opacity": 0.55,
      "stroke-width": 1,
      "stroke-dasharray": "4 4",
    }));
  }

  const spanYears = xMax - xMin;
  const xStep = spanYears > 12 ? 3 : spanYears > 6 ? 2 : 1;
  const firstTick = Math.ceil(xMin / xStep) * xStep;
  const hasAi = datasets[0] === "ai" || datasets[1] === "ai";
  for (let x = firstTick; x <= xMax + 0.001; x += xStep) {
    const xx = px(x);
    svg.append(svgEl("line", { x1: xx, y1: plot.bottom, x2: xx, y2: plot.bottom + 5, stroke: "var(--ink)" }));
    const label = view === "peak"
      ? (x === 0 ? (hasAi ? "Peak / Latest" : "Peak") : `${x > 0 ? "+" : ""}${x}y`)
      : (x === 0 ? "Start" : compact ? `${x}y` : `Year ${x}`);
    svg.append(svgEl("text", {
      x: xx,
      y: plot.bottom + (compact ? 21 : 19),
      "text-anchor": x === firstTick && xx - plot.left < 20 ? "start" : x + xStep > xMax && plot.right - xx < 20 ? "end" : "middle",
      fill: view === "peak" && x === 0 ? "var(--ink)" : "var(--ink-2)",
      "font-size": axisFont,
      "font-weight": view === "peak" && x === 0 ? 600 : 400,
    }, label));
  }

  if (view === "peak") {
    const zeroX = px(0);
    svg.append(svgEl("line", {
      x1: zeroX,
      y1: plot.top,
      x2: zeroX,
      y2: plot.bottom,
      stroke: "var(--ink-2)",
      "stroke-opacity": 0.7,
      "stroke-width": 1,
      "stroke-dasharray": "4 4",
    }));
    svg.append(svgEl("text", {
      x: plot.right,
      y: plot.bottom + 44,
      "text-anchor": "end",
      fill: "var(--ink-2)",
      "font-size": Math.max(11, axisFont * 0.9),
    }, "Historical records only, not a forecast"));
  }

  const placedTopLabels: LabelBox[] = [];
  const burstSeen = new Set<DatasetId>();
  const burstEls: SVGElement[] = [];
  series.forEach((one, index) => {
    const id = datasets[index];
    const bx = view === "peak" ? one.burstYearsFromPeak : one.burstYearsFromStart;
    if (bx === null || burstSeen.has(id)) return;
    burstSeen.add(id);
    const xx = px(bx);
    const burstLine = svgEl("line", {
      x1: xx,
      y1: plot.top,
      x2: xx,
      y2: plot.bottom,
      stroke: "var(--key-date)",
      "stroke-width": 1.5,
      "stroke-dasharray": "3 4",
    });
    svg.append(burstLine);
    burstEls.push(burstLine);
    const text = `${names[id]} burst`;
    const width = text.length * labelFont * 0.56;
    const anchorEnd = xx + width > plot.right - 4;
    const tx = anchorEnd ? Math.max(plot.left + width, xx - 5) : Math.min(plot.right - width, xx + 5);
    const box: LabelBox = { x: anchorEnd ? tx - width : tx, y: 12, width, height: labelFont };
    if (!placedTopLabels.some((prev) => labelsOverlap(box, prev, 6))) {
      placedTopLabels.push(box);
      const burstLabel = svgEl("text", {
        x: tx,
        y: 16,
        "text-anchor": anchorEnd ? "end" : "start",
        "dominant-baseline": "middle",
        fill: "var(--key-date)",
        "font-size": labelFont,
        "font-weight": 600,
      }, text);
      svg.append(burstLabel);
      burstEls.push(burstLabel);
    }
  });

  const identical = datasets[0] === datasets[1] && series[0].points.length === series[1].points.length
    && series[0].points.every((pt, i) => Math.abs(pt.total - (series[1].points[i]?.total ?? -1)) < 0.01);

  const sideLabels = sideSubjects(names[datasets[0]], names[datasets[1]]);
  const endLabels: { x: number; y: number; text: string; color: string; anchor: "start" | "end"; box: LabelBox }[] = [];
  const curveSpecs: { path: SVGPathElement; clipRect: SVGRectElement | null; totalLen: number }[] = [];
  const chosenSpecs: {
    index: 0 | 1;
    circle: SVGCircleElement;
    from: { cx: number; cy: number } | null;
    to: { cx: number; cy: number };
  }[] = [];
  const chosenPos: [{ cx: number; cy: number } | null, { cx: number; cy: number } | null] = [null, null];
  const pathDs: [string, string] = ["", ""];
  const fullClipWidth = plot.right - plot.left + 16;

  series.forEach((one, index) => {
    const color = index === 0 ? "var(--a)" : "var(--b)";
    const textColor = index === 0 ? "var(--a)" : "var(--b-text)";
    const d = buildLinePath(one.points, xKey, yKey, px, py);
    pathDs[index] = d;
    if (!d) return;
    const dashedSame = index === 1 && identical;
    const pathAttrs: Record<string, string | number> = {
      d,
      fill: "none",
      stroke: color,
      "stroke-width": 2.5,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    };
    if (dashedSame) pathAttrs["stroke-dasharray"] = "6 4";
    const path = svgEl("path", pathAttrs);
    let clipRect: SVGRectElement | null = null;
    if (dashedSame) {
      clipRect = svgEl("rect", {
        x: plot.left - 8,
        y: plot.top - 8,
        width: fullClipWidth,
        height: plot.bottom - plot.top + 16,
      });
      const defs = svgEl("defs");
      const clipPath = svgEl("clipPath", { id: "growth-reveal-clip" });
      clipPath.append(clipRect);
      defs.append(clipPath);
      const group = svgEl("g", { "clip-path": "url(#growth-reveal-clip)" });
      group.append(path);
      svg.append(defs, group);
      curveSpecs.push({ path, clipRect, totalLen: 0 });
    } else {
      svg.append(path);
      const totalLen = typeof path.getTotalLength === "function" ? path.getTotalLength() : 0;
      curveSpecs.push({ path, clipRect: null, totalLen });
    }

    const chosenVal = one.chosen?.[yKey] ?? null;
    if (one.chosen && chosenVal !== null) {
      const cx = px(one.chosen[xKey]);
      const cy = py(chosenVal);
      chosenPos[index] = { cx, cy };
      const circle = svgEl("circle", {
        cx,
        cy,
        r: 5.5,
        fill: "var(--paper)",
        stroke: color,
        "stroke-width": 2.5,
      });
      svg.append(circle);
      chosenSpecs.push({
        index: index as 0 | 1,
        circle,
        from: existing?.chosenPos[index] ?? null,
        to: { cx, cy },
      });
    }

    const validPoints = one.points.filter((point) => point[yKey] !== null);
    const last = validPoints[validPoints.length - 1];
    if (last) {
      const lx = px(last[xKey]);
      const ly = py(last[yKey]!);
      const label = sideLabels[index];
      const width = label.length * labelFont * 0.58;
      const anchorEnd = lx + width + 10 > plot.right;
      const x = anchorEnd ? Math.max(plot.left + width, lx - 10) : lx + 10;
      const boxLeft = anchorEnd ? x - width : x;
      const y = Math.max(plot.top + labelFont * 0.7, Math.min(plot.bottom - labelFont * 0.7, ly));
      endLabels.push({
        x,
        y,
        text: label,
        color: textColor,
        anchor: anchorEnd ? "end" : "start",
        box: { x: boxLeft, y: y - labelFont / 2, width, height: labelFont },
      });
    }
  });

  if (endLabels.length === 2 && labelsOverlap(endLabels[0].box, endLabels[1].box, 4)) {
    const [upper, lower] = endLabels[0].y <= endLabels[1].y
      ? [endLabels[0], endLabels[1]]
      : [endLabels[1], endLabels[0]];
    const gap = labelFont * 0.9;
    upper.y = Math.max(plot.top + labelFont * 0.7, upper.y - gap);
    lower.y = Math.min(plot.bottom - labelFont * 0.7, lower.y + gap);
  }
  const endLabelEls: SVGTextElement[] = [];
  for (const lbl of endLabels) {
    const labelEl = svgEl("text", {
      x: lbl.x,
      y: lbl.y,
      "text-anchor": lbl.anchor,
      "dominant-baseline": "middle",
      fill: lbl.color,
      "font-size": labelFont,
      "font-weight": 600,
    }, lbl.text);
    svg.append(labelEl);
    endLabelEls.push(labelEl);
  }

  const scrubLayer = svgEl("g", { "data-scrub-layer": "" });
  svg.append(scrubLayer);

  const steps = [...new Set(allPoints.filter((point) => point[yKey] !== null).map((point) => point[xKey]))].sort((a, b) => a - b);
  const curveKey = JSON.stringify([view, xMin, xMax, yMax, pathDs]);
  const nextState: PlotState = {
    options,
    xMin,
    xMax,
    yMax,
    plot,
    xKey,
    yKey,
    scrubX: existing?.options.view === view ? existing.scrubX : null,
    steps,
    scrubLayer,
    animFrame: 0,
    curveKey,
    chosenPos,
  };
  plotStates.set(svg, nextState);
  paintScrub(nextState);

  const labelView = view === "indexed" ? "from start" : view === "dollars" ? "total dollars" : "around peak";
  svg.setAttribute(
    "aria-label",
    `Growth chart (${labelView}): ${sideLabels[0]} and ${sideLabels[1]}. ${readout.textContent ?? ""}`,
  );

  const shouldAnimate = options.animate !== false
    && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!shouldAnimate) return;

  const curvesChanged = Boolean(options.entering) || !existing || existing.curveKey !== curveKey;
  if (curvesChanged) {
    const applyCurvesFrame = (progress: number) => {
      const eased = 1 - Math.pow(1 - progress, 3);
      for (const spec of curveSpecs) {
        if (spec.clipRect) {
          spec.clipRect.setAttribute("width", String(fullClipWidth * eased));
        } else if (spec.totalLen > 0) {
          if (progress >= 1) {
            spec.path.removeAttribute("stroke-dasharray");
            spec.path.removeAttribute("stroke-dashoffset");
          } else {
            spec.path.setAttribute("stroke-dasharray", String(spec.totalLen));
            spec.path.setAttribute("stroke-dashoffset", String(spec.totalLen * (1 - eased)));
          }
        }
      }
      const dotT = Math.max(0, Math.min(1, (progress - 0.35) / 0.65));
      const dotEased = 1 - Math.pow(1 - dotT, 3);
      for (const chosen of chosenSpecs) {
        chosen.circle.setAttribute("r", String(progress >= 1 ? 5.5 : 5.5 * dotEased));
      }
      const fadeT = Math.max(0, Math.min(1, (progress - 0.45) / 0.55));
      for (const el of [...burstEls, ...endLabelEls]) {
        if (progress >= 1) el.style.removeProperty("opacity");
        else el.style.opacity = String(fadeT);
      }
    };

    let start: number | null = null;
    const step = (now: number) => {
      start ??= now;
      const progress = Math.max(0, Math.min(1, (now - start) / 550));
      applyCurvesFrame(progress);
      if (progress < 1) {
        nextState.animFrame = requestAnimationFrame(step);
      } else {
        nextState.animFrame = 0;
      }
    };
    applyCurvesFrame(0);
    nextState.animFrame = requestAnimationFrame(step);
    return;
  }

  const moving = chosenSpecs.filter((spec) => spec.from && Math.hypot(spec.to.cx - spec.from.cx, spec.to.cy - spec.from.cy) > 0.5);
  if (moving.length > 0) {
    let start: number | null = null;
    const step = (now: number) => {
      start ??= now;
      const progress = Math.max(0, Math.min(1, (now - start) / 350));
      const eased = 1 - Math.pow(1 - progress, 3);
      for (const spec of moving) {
        const from = spec.from!;
        const cx = from.cx + (spec.to.cx - from.cx) * eased;
        const cy = from.cy + (spec.to.cy - from.cy) * eased;
        spec.circle.setAttribute("cx", String(cx));
        spec.circle.setAttribute("cy", String(cy));
        spec.circle.setAttribute("r", String(progress < 1 ? 5.5 + 1.5 * Math.sin(progress * Math.PI) : 5.5));
        nextState.chosenPos[spec.index] = { cx, cy };
      }
      if (progress < 1) {
        nextState.animFrame = requestAnimationFrame(step);
      } else {
        nextState.animFrame = 0;
      }
    };
    nextState.animFrame = requestAnimationFrame(step);
  }
}
