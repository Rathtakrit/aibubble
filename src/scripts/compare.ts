import {
  adjustDatasetForInflation,
  BUBBLE_NAMES,
  changeLine,
  comparisonLine,
  cpiBaseLabel,
  cpiData,
  datasets,
  formatCompareQuery,
  formatTotal,
  growthLine,
  growthSeries,
  labelsOverlap,
  moments,
  momentOptions,
  packedOn,
  parseCompareQuery,
  percentDifference,
  recordedDates,
  resolveSideDate,
  sideSubject,
  sideSubjects,
  topShare,
  totalOn,
} from "../lib/compare.ts";
import type {
  CompareDataset,
  CompareQuerySide,
  GrowthSeries,
  GrowthView,
  LabelBox,
  Measure,
  Moment,
  SidePick,
} from "../lib/compare.ts";
import { dayLabel, publisherName } from "../lib/timeline.ts";
import { readVisit, restoreTabLinks, tabStorage, writeVisit } from "../lib/visit.ts";
import type { Visit } from "../lib/visit.ts";
import { cancelGrowthAnimation, renderGrowthChart } from "./compare-growth.ts";

type Side = {
  dataset: CompareDataset;
  pick: SidePick;
  date: string;
  players: Set<string> | null;
};

type Frame = {
  selected: CompareDataset;
  values: ReturnType<typeof totalOn>["values"];
  total: number;
  baseline: ReturnType<typeof totalOn>;
  start: string;
  circles: ReturnType<typeof packedOn>;
  change: number | null;
  growth: GrowthSeries;
};

const root = document.querySelector<HTMLElement>(".compare-page");
if (root) {
  const names = BUBBLE_NAMES;
  const labels: Record<Moment, string> = { start: "Start", lowest: "Lowest", peak: "Peak", latest: "Latest" };
  const sides: Side[] = [
    { dataset: datasets[0], pick: { kind: "moment", moment: "lowest" }, date: moments(datasets[0]).lowest!, players: null },
    { dataset: datasets[1], pick: { kind: "moment", moment: "peak" }, date: moments(datasets[1]).peak!, players: null },
  ];

  const shortSideNames = () => sideSubjects(names[sides[0].dataset.id], names[sides[1].dataset.id]);
  const fullSideSubjects = (frames: Frame[]) => sideSubjects(
    sideSubject(sides[0].dataset.id, sides[0].pick, dayLabel(sides[0].date), sides[0].players !== null && frames[0].values.length === 1 ? frames[0].values[0].company.name : undefined),
    sideSubject(sides[1].dataset.id, sides[1].pick, dayLabel(sides[1].date), sides[1].players !== null && frames[1].values.length === 1 ? frames[1].values[0].company.name : undefined),
  );

  const applySidePick = (side: Side, dataset: CompareDataset, pick: SidePick, playerIds?: string[]) => {
    side.dataset = dataset;
    side.pick = pick;
    side.date = resolveSideDate(dataset, pick) ?? moments(dataset).start!;
    if (playerIds === undefined) {
      side.players = null;
      return;
    }
    const allIds = dataset.companies.map((company) => company.id);
    const chosen = new Set(playerIds);
    const allSelected = chosen.size === allIds.length && allIds.every((id) => chosen.has(id));
    side.players = allSelected ? null : chosen;
  };

  const phone = window.matchMedia("(max-width: 899px)");
  const pickers = Array.from(root.querySelectorAll<HTMLDetailsElement>(".picker"));
  const syncPickers = () => {
    for (const picker of pickers) picker.open = !phone.matches;
  };
  for (const picker of pickers) {
    picker.addEventListener("toggle", () => {
      if (!phone.matches || !picker.open) return;
      for (const other of pickers) if (other !== picker) other.open = false;
    });
  }
  phone.addEventListener("change", syncPickers);
  syncPickers();

  let measure: Measure = "size";
  let growthView: GrowthView = "indexed";
  let inflation = false;
  let inspected: { sideIndex: 0 | 1; companyId: string } | null = null;
  let focusedSide: 0 | 1 | null = null;
  let hoverFocusSide: 0 | 1 | null = null;

  const visitStorage = tabStorage();
  // A tab with an explicit query or fragment keeps its destination.
  const visitLinks = Array.from(root.querySelectorAll<HTMLAnchorElement>(".site-nav a[href], .phone-pages a[href]"))
    .filter((link) => link.search === "" && link.hash === "");
  restoreTabLinks(visitLinks, visitStorage);

  const queryState = parseCompareQuery(window.location.search);
  if (queryState) {
    if (queryState.sides) {
      queryState.sides.forEach((entry, index) => {
        const dataset = datasets.find((one) => one.id === entry.dataset);
        if (dataset) applySidePick(sides[index], dataset, entry.pick, entry.players);
      });
    }
    if (queryState.measure) measure = queryState.measure;
    if (queryState.growthView) growthView = queryState.growthView;
    if (queryState.inflation !== undefined) inflation = queryState.inflation;
  } else if (window.location.search === "") {
    const savedCompare = readVisit(window.location.pathname, visitStorage)?.compare;
    for (const [index, pick] of (savedCompare?.sides ?? []).slice(0, 2).entries()) {
      const side = sides[index];
      const dataset = datasets.find((one) => one.id === pick.dataset);
      if (!side || !dataset) continue;
      if (pick.moment === "date" && typeof pick.date === "string" && recordedDates(dataset).includes(pick.date)) {
        applySidePick(side, dataset, { kind: "date", date: pick.date });
      } else {
        const moment = momentOptions(dataset.id).find((option) => option.id === pick.moment)?.id;
        if (moment) applySidePick(side, dataset, { kind: "moment", moment });
      }
    }
    if (savedCompare?.measure === "size" || savedCompare?.measure === "change" || savedCompare?.measure === "growth") {
      measure = savedCompare.measure;
    }
    if (savedCompare?.growthView === "indexed" || savedCompare?.growthView === "dollars" || savedCompare?.growthView === "peak") {
      growthView = savedCompare.growthView;
    }
    if (typeof savedCompare?.inflation === "boolean") inflation = savedCompare.inflation;
  }

  let playerSide = "0";
  const syncPlayers = () => {
    for (const panel of root.querySelectorAll<HTMLElement>("[data-player-panel]")) panel.hidden = phone.matches && panel.dataset.playerPanel !== playerSide;
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-player-side]")) button.setAttribute("aria-pressed", String(button.dataset.playerSide === playerSide));
  };
  let sourceSide = "0";
  let sourcePeriod = "chosen";
  let sourcePage = 0;
  const syncSources = () => {
    for (const section of root.querySelectorAll<HTMLElement>("[data-source-panel]")) section.hidden = phone.matches && section.dataset.sourcePanel !== sourceSide;
    for (const line of root.querySelectorAll<HTMLElement>("[data-source-missing]")) line.hidden = phone.matches && line.dataset.sourceMissing !== sourceSide;
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-source-side]")) button.setAttribute("aria-pressed", String(button.dataset.sourceSide === sourceSide));
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-source-period]")) button.setAttribute("aria-pressed", String(button.dataset.sourcePeriod === sourcePeriod));
    const panels = Array.from(root.querySelectorAll<HTMLElement>("[data-source-panel]"));
    const active = panels.find((panel) => panel.dataset.sourcePanel === sourceSide);
    const pageCount = Math.max(1, Math.ceil((active?.querySelectorAll(".source").length ?? 0) / 16));
    sourcePage = Math.min(sourcePage, pageCount - 1);
    for (const panel of panels) {
      for (const [index, link] of Array.from(panel.querySelectorAll<HTMLElement>(".source")).entries()) link.hidden = phone.matches && Math.floor(index / 16) !== sourcePage;
    }
    query("[data-source-pagination]").toggleAttribute("hidden", !phone.matches || pageCount === 1);
    query("[data-source-page-label]").textContent = `${sourcePage + 1} / ${pageCount}`;
    query<HTMLButtonElement>('[data-source-page="previous"]').disabled = sourcePage === 0;
    query<HTMLButtonElement>('[data-source-page="next"]').disabled = sourcePage === pageCount - 1;
  };
  let animation = 0;
  let previousMeasure: Measure | null = null;
  const barLengths: [number, number] = [0, 0];
  const barDatasets: [string | null, string | null] = [null, null];
  let pendingSwap = false;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const svgNS = "http://www.w3.org/2000/svg";
  const textContext = document.createElement("canvas").getContext("2d")!;
  const query = <T extends Element>(selector: string) => root.querySelector<T>(selector)!;
  const signed = (value: number | null) => value === null ? "No Start value" : `${value >= 0 ? "+" : "-"}${Math.round(Math.abs(value))}%`;
  const selectedDataset = (side: Side): CompareDataset => ({
    ...side.dataset,
    companies: side.dataset.companies.filter((company) => !side.players || side.players.has(company.id)),
  });
  const dialog = (name: string) => query<HTMLDialogElement>(`[data-dialog="${name}"]`);
  const addText = (parent: Element, tag: string, text: string) => {
    const element = document.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
  };

  // One frame per side index, kept until that side's dataset, date or ticked set changes, so
  // ticking a company repacks one drawing, not both.
  const frameSlots: { key: string; frame: Frame }[] = [];
  const frameKey = (side: Side) => `${side.dataset.id}|${side.date}|${inflation ? "real" : "nom"}|${side.players ? [...side.players].sort().join(",") : "*"}`;
  const frameFor = (side: Side, index: number): Frame => {
    const key = frameKey(side);
    const slot = frameSlots[index];
    if (slot && slot.key === key) return slot.frame;
    const baseSelected = selectedDataset(side);
    const selected = inflation ? adjustDatasetForInflation(baseSelected) : baseSelected;
    const snapshot = totalOn(selected, side.date);
    const start = moments(side.dataset).start!;
    const baseline = totalOn(selected, start);
    const frame: Frame = {
      ...snapshot,
      selected,
      baseline,
      start,
      circles: packedOn(selected, side.date),
      change: percentDifference(snapshot.total, baseline.total),
      growth: growthSeries(selected, side.date, recordedDates(side.dataset)),
    };
    frameSlots[index] = { key, frame };
    return frame;
  };

  const syncExposureIsolation = () => {
    const active = measure === "size" ? (focusedSide ?? hoverFocusSide) : null;
    for (const index of [0, 1] as const) {
      query(`[data-size] [data-exposure="${index}"]`).toggleAttribute("data-dimmed", active !== null && active !== index);
      query(`[data-focus-side="${index}"]`).setAttribute("aria-pressed", String(focusedSide === index));
    }
  };

  const syncBubbleReadout = (frames: Frame[]) => {
    const card = query<HTMLElement>("[data-bubble-readout]");
    for (const circle of root!.querySelectorAll<SVGCircleElement>("[data-size] .company[data-selected]")) {
      circle.removeAttribute("data-selected");
    }
    if (measure !== "size" || !inspected) {
      card.hidden = true;
      return;
    }
    const frame = frames[inspected.sideIndex];
    const entry = frame?.values.find((item) => item.company.id === inspected!.companyId);
    if (!entry) {
      inspected = null;
      card.hidden = true;
      return;
    }
    const sideName = shortSideNames()[inspected.sideIndex];
    const share = frame.total > 0 ? (entry.value / frame.total) * 100 : 0;
    const shareText = share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`;
    query("[data-readout-name]").textContent = `${entry.company.name} · ${sideName}`;
    const metaText = `${formatTotal(entry.value)} · ${shareText} of ${sideName} · ${dayLabel(entry.point.date)}`;
    query("[data-readout-meta]").textContent = inflation ? `${metaText} · ${cpiBaseLabel()} $` : metaText;
    const link = query<HTMLAnchorElement>("[data-readout-source]");
    link.href = entry.point.source;
    link.textContent = `${publisherName(entry.point.source)}, ${dayLabel(entry.point.date)} ↗`;
    card.dataset.side = String(inspected.sideIndex);
    card.hidden = false;
    const target = root!.querySelector<SVGCircleElement>(`[data-shape="${inspected.sideIndex}-${entry.company.id}"]`);
    if (target) target.setAttribute("data-selected", "true");
  };

  // The checkbox lists are kept in place while their companies stay the same, so a tick keeps
  // keyboard focus on its own checkbox.
  const playerPanels: HTMLFieldSetElement[] = [];
  const playerPanelKeys: string[] = [];
  const syncPlayerPanels = () => {
    const groups = query("[data-player-groups]");
    const shortNames = shortSideNames();
    sides.forEach((side, index) => {
      const entries = totalOn(inflation ? adjustDatasetForInflation(side.dataset) : side.dataset, side.date).values;
      const key = `${side.dataset.id}|${side.date}|${inflation ? "real" : "nom"}|${shortNames[index]}|${entries.map((entry) => entry.company.id).join(",")}`;
      if (!playerPanels[index] || playerPanelKeys[index] !== key) {
        const fieldset = document.createElement("fieldset");
        fieldset.dataset.playerPanel = String(index);
        const legend = addText(fieldset, "legend", `${shortNames[index]} · ${dayLabel(side.date)}`);
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.dataset.playerToggle = String(index);
        legend.append(toggle);
        const grid = document.createElement("div");
        grid.className = "player-grid";
        for (const entry of entries) {
          const label = document.createElement("label");
          const input = document.createElement("input");
          input.type = "checkbox";
          input.dataset.player = entry.company.id;
          input.dataset.side = String(index);
          label.append(input);
          addText(label, "span", entry.company.name);
          addText(label, "span", formatTotal(entry.value)).className = "amount";
          grid.append(label);
        }
        fieldset.append(grid);
        const previous = playerPanels[index];
        playerPanels[index] = fieldset;
        playerPanelKeys[index] = key;
        if (previous) previous.replaceWith(fieldset);
        else groups.append(fieldset);
      }
      const fieldset = playerPanels[index];
      for (const input of fieldset.querySelectorAll<HTMLInputElement>("input[data-player]")) {
        input.checked = !side.players || side.players.has(input.dataset.player!);
      }
      const toggle = fieldset.querySelector<HTMLButtonElement>("[data-player-toggle]")!;
      const anySelected = totalOn(selectedDataset(side), side.date).values.length > 0;
      toggle.textContent = anySelected ? "Clear" : "All";
      toggle.setAttribute("aria-label", `${anySelected ? "Clear" : "Select all"} companies for ${shortNames[index]}`);
      if (groups.children[index] !== fieldset) groups.insertBefore(fieldset, groups.children[index] ?? null);
    });
    for (const button of root!.querySelectorAll<HTMLButtonElement>("[data-player-side]")) {
      button.textContent = shortNames[Number(button.dataset.playerSide)];
    }
    syncPlayers();
    const inputs = Array.from(groups.querySelectorAll<HTMLInputElement>("input[data-player]"));
    const available = inputs.length;
    const checked = inputs.filter((input) => input.checked).length;
    query('[data-open="players"]').textContent = phone.matches ? `Players ${checked}/${available}` : `Players: ${checked} of ${available}`;
  };

  const sourcePanels: HTMLElement[] = [];
  const sourceFrames: (Frame | null)[] = [];
  const sourceBaselines: (boolean | null)[] = [];
  const sourceMeasures: (Measure | null)[] = [];
  const sourceInflations: (boolean | null)[] = [];
  const sourceLabels: string[] = [];
  const syncSourcePanels = (frames: Frame[]) => {
    const sources = query("[data-sources]");
    const shortNames = shortSideNames();
    for (const button of root!.querySelectorAll<HTMLButtonElement>("[data-source-side]")) {
      button.textContent = shortNames[Number(button.dataset.sourceSide)];
    }
    frames.forEach((frame, index) => {
      const baseline = sourcePeriod === "start";
      if (sourcePanels[index] && sourceFrames[index] === frame && sourceBaselines[index] === baseline && sourceMeasures[index] === measure && sourceInflations[index] === inflation && sourceLabels[index] === shortNames[index]) return;
      const section = document.createElement("section");
      section.dataset.sourcePanel = String(index);
      addText(section, "h3", `${shortNames[index]} · ${dayLabel(baseline ? frame.start : sides[index].date)}`);
      const grid = document.createElement("div");
      grid.className = "source-grid";
      for (const entry of baseline ? frame.baseline.values : frame.values) {
        const link = document.createElement("a");
        link.className = "source";
        link.href = entry.point.source;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = `${entry.company.name} · ${formatTotal(entry.value).replace("$", "")} · ${publisherName(entry.point.source)}, ${dayLabel(entry.point.date)} ↗`;
        grid.append(link);
      }
      const burst = sides[index].dataset.burst;
      if (measure === "growth" && burst) {
        const link = document.createElement("a");
        link.className = "source";
        link.href = burst.source;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = `${names[sides[index].dataset.id]} burst · ${publisherName(burst.source)}, ${dayLabel(burst.date)} ↗`;
        grid.append(link);
      }
      if (inflation) {
        const link = document.createElement("a");
        link.className = "source";
        link.href = cpiData.source;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = `US CPI-U (${cpiBaseLabel()} dollars) · ${publisherName(cpiData.source)}, ${dayLabel(cpiData.base_date)} ↗`;
        grid.append(link);
      }
      if (!grid.childElementCount) addText(grid, "p", "No recorded values selected.");
      section.append(grid);
      const previous = sourcePanels[index];
      sourcePanels[index] = section;
      sourceFrames[index] = frame;
      sourceBaselines[index] = baseline;
      sourceMeasures[index] = measure;
      sourceInflations[index] = inflation;
      sourceLabels[index] = shortNames[index];
      if (previous) previous.replaceWith(section);
      else sources.append(section);
      if (sources.children[index] !== section) sources.insertBefore(section, sources.children[index] ?? null);
    });
  };

  const toQuerySide = (side: Side): CompareQuerySide => {
    const allIds = side.dataset.companies.map((company) => company.id);
    const allSelected = !side.players || (side.players.size === allIds.length && allIds.every((id) => side.players!.has(id)));
    return {
      dataset: side.dataset.id,
      pick: side.pick,
      ...(allSelected ? {} : { players: allIds.filter((id) => side.players!.has(id)) }),
    };
  };

  // The tab's record of Compare's picks, written only when they change; its tab links then lead
  // back to them.
  let savedState = "";
  const saveVisit = (): void => {
    const isDefault = sides[0].dataset.id === "ai"
      && sides[0].pick.kind === "moment" && sides[0].pick.moment === "lowest" && !sides[0].players
      && sides[1].dataset.id === "dotcom"
      && sides[1].pick.kind === "moment" && sides[1].pick.moment === "peak" && !sides[1].players
      && measure === "size"
      && !inflation;
    const queryString = formatCompareQuery({
      sides: [toQuerySide(sides[0]), toQuerySide(sides[1])],
      measure,
      growthView,
      inflation,
    }, isDefault);
    const nextAddress = `${window.location.pathname}${queryString}`;
    if (nextAddress !== `${window.location.pathname}${window.location.search}`) {
      history.replaceState(null, "", nextAddress);
    }
    const visit: Visit = {
      address: nextAddress,
      compare: {
        sides: sides.map((side) => side.pick.kind === "date"
          ? { dataset: side.dataset.id, moment: "date", date: side.date }
          : { dataset: side.dataset.id, moment: side.pick.moment }),
        measure,
        growthView,
        inflation,
      },
    };
    const value = JSON.stringify(visit);
    if (value === savedState) return;
    savedState = value;
    writeVisit(visit, visitStorage);
    restoreTabLinks(visitLinks, visitStorage);
  };

  function render(animate = true) {
    cancelAnimationFrame(animation);
    cancelGrowthAnimation(query<SVGSVGElement>("[data-growth-svg]"));
    const enteringChange = previousMeasure !== "change";
    const enteringGrowth = previousMeasure !== "growth";
    const swapped = pendingSwap;
    pendingSwap = false;
    previousMeasure = measure;
    saveVisit();
    root!.dataset.measureActive = measure;
    if (measure !== "size") {
      focusedSide = null;
      hoverFocusSide = null;
      inspected = null;
    }
    const frames = sides.map((side, index) => frameFor(side, index));
    const [subjectA, subjectB] = fullSideSubjects(frames);
    const shortNames = shortSideNames();
    query("[data-size]").toggleAttribute("hidden", measure !== "size");
    query("[data-size-legend]").toggleAttribute("hidden", measure !== "size");
    query("[data-change]").toggleAttribute("hidden", measure !== "change");
    query("[data-growth]").toggleAttribute("hidden", measure !== "growth");
    query("[data-inflation]").setAttribute("aria-pressed", String(inflation));
    query("[data-currency-note]").textContent = inflation
      ? `Circle area shows the total value of the selected companies on one scale. Values are in ${cpiBaseLabel()} US dollars, adjusted with US CPI-U (Consumer Price Index, a measure of average US consumer prices). B means billion and T means trillion.`
      : "Circle area shows the total value of the selected companies on one scale. Values are in US dollars, not adjusted for inflation. B means billion and T means trillion.";
    for (const button of root!.querySelectorAll<HTMLButtonElement>("[data-measure]")) {
      button.setAttribute("aria-pressed", String(button.dataset.measure === measure));
    }
    for (const button of root!.querySelectorAll<HTMLButtonElement>("[data-growth-view]")) {
      button.setAttribute("aria-pressed", String(button.dataset.growthView === growthView));
    }
    query("[data-result]").textContent = measure === "growth"
      ? growthLine(frames[0].growth, frames[1].growth, subjectA, subjectB)
      : measure === "change"
      ? changeLine(frames[0], frames[1], subjectA, subjectB)
      : comparisonLine(frames[0].total, frames[1].total, subjectA, subjectB);

    // Animate the currently displayed geometry, including interrupted transitions.
    const tweens: { element: Element; attribute: string; from: number; to: number }[] = [];
    const barTweens: {
      index: 0 | 1;
      bar: SVGRectElement;
      label: SVGTextElement;
      from: number;
      to: number;
      targetFalling: boolean;
    }[] = [];
    const tween = (element: Element, attribute: string, to: number, initial = to) => {
      const from = element.hasAttribute(attribute) ? Number(element.getAttribute(attribute)) : initial;
      tweens.push({ element, attribute, from, to });
    };
    const maximum = Math.max(...frames.map((f) => f.total), 1);
    const changeMaximum = Math.max(...frames.map((f) => Math.abs(f.change ?? 0)), 1);
    // SVG units shrink with the viewport; keep labels and minimum bars in screen pixels.
    const drawingWidth = query<HTMLElement>(".drawing").getBoundingClientRect().width || 620;
    const unitsPerPixel = 620 / drawingWidth;
    const fontSize = Math.max(13, 12 * unitsPerPixel);
    const nameLabels: { label: SVGTextElement; circle: SVGCircleElement; width: number }[] = [];
    const drawingFont = getComputedStyle(query(".drawing")).fontFamily;
    textContext.font = `${fontSize}px ${drawingFont}`;
    const barLabelWidth = Math.min(240, Math.max(...frames.map((f, i) =>
      textContext.measureText(`${shortNames[i]}: ${signed(f.change)}`).width)));
    const barReach = Math.max(3 * unitsPerPixel, 290 - barLabelWidth - 8 * unitsPerPixel);
    const legendLabels = sideSubjects(
      sideSubject(sides[0].dataset.id, sides[0].pick, dayLabel(sides[0].date)),
      sideSubject(sides[1].dataset.id, sides[1].pick, dayLabel(sides[1].date)),
    ).map((text) => text.replace(" at ", " · ").replace(" on ", " · "));

    sides.forEach((side, index) => {
      const panel = query<HTMLElement>(`[data-side="${index}"]`);
      const frame = frames[index];
      for (const button of panel.querySelectorAll<HTMLButtonElement>("[data-bubble]")) button.setAttribute("aria-pressed", String(button.dataset.bubble === side.dataset.id));
      const options = momentOptions(side.dataset.id);
      const pillRow = panel.querySelector(".moment-pills")!;
      const existing = Array.from(pillRow.querySelectorAll<HTMLButtonElement>("[data-moment]"));
      if (existing.map((button) => button.dataset.moment).join() !== options.map((option) => option.id).join()) {
        pillRow.replaceChildren();
        for (const option of options) {
          const button = document.createElement("button");
          button.type = "button";
          button.dataset.moment = option.id;
          pillRow.append(button);
        }
      }
      const activeMoment = side.pick.kind === "moment" ? side.pick.moment : null;
      for (const button of pillRow.querySelectorAll<HTMLButtonElement>("[data-moment]")) {
        button.setAttribute("aria-pressed", String(button.dataset.moment === activeMoment));
        button.textContent = options.find((option) => option.id === button.dataset.moment)!.label;
      }

      const dateSelect = panel.querySelector<HTMLSelectElement>("[data-date-select]")!;
      if (dateSelect.dataset.datasetId !== side.dataset.id) {
        dateSelect.replaceChildren();
        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = "Pick a date...";
        dateSelect.append(placeholder);
        for (const date of recordedDates(side.dataset)) {
          const option = document.createElement("option");
          option.value = date;
          option.textContent = dayLabel(date);
          dateSelect.append(option);
        }
        dateSelect.dataset.datasetId = side.dataset.id;
      }
      dateSelect.value = side.pick.kind === "date" ? side.date : "";
      dateSelect.dataset.active = String(side.pick.kind === "date");

      const momentLabel = side.pick.kind === "date"
        ? dayLabel(side.date)
        : side.dataset.id === "ai" && (side.pick.moment === "latest" || side.pick.moment === "peak")
        ? "Current"
        : labels[side.pick.moment];
      panel.querySelector("[data-tile]")!.textContent = `${names[side.dataset.id]} · ${side.pick.kind === "date" ? momentLabel : momentLabel.toLowerCase()}`;
      panel.querySelector("[data-total]")!.textContent = formatTotal(frame.total);
      panel.querySelector("[data-caption]")!.textContent = frame.values.length === 1
        ? `${frame.values[0].company.name} · ${phone.matches ? "" : "on "}${dayLabel(side.date)} · 1 company`
        : `${phone.matches ? "" : "on "}${dayLabel(side.date)} · ${frame.values.length} ${phone.matches ? "cos" : "companies"}`;
      const share = topShare(frame.values);
      panel.querySelector("[data-concentration]")!.textContent = share === null ? "" : `Top 3 hold ${share}% of value`;

      const group = query<SVGGElement>(`[data-size] [data-exposure="${index}"]`);
      const r = 225 * Math.sqrt(frame.total / maximum);
      const shapes = [
        { key: `${index}-frame`, companyId: "", x: 300, y: 485 - r, r, title: `${names[side.dataset.id]}: ${formatTotal(frame.total)}` },
        ...frame.circles.map((circle) => ({
          key: `${index}-${circle.company.id}`,
          companyId: circle.company.id,
          x: 300 + (circle.x - 50) * r / 48,
          y: 485 - r + (circle.y - 50) * r / 48,
          r: circle.r * r / 48,
          title: `${circle.company.name}: ${formatTotal(circle.value)} (${dayLabel(circle.point.date)})`,
        })),
      ];
      for (const label of group.querySelectorAll("[data-company-label]")) label.remove();
      const active = new Set(shapes.map((shape) => shape.key));
      const existingShapes = new Map<string, SVGCircleElement>();
      for (const circle of group.querySelectorAll<SVGCircleElement>("[data-shape]")) {
        const key = circle.dataset.shape!;
        existingShapes.set(key, circle);
        if (!active.has(key)) {
          tween(circle, "r", 0);
          circle.setAttribute("data-exiting", "");
        }
      }
      for (const shape of shapes) {
        let circle = existingShapes.get(shape.key);
        const isCompany = shape.companyId !== "";
        if (!circle) {
          circle = document.createElementNS(svgNS, "circle");
          circle.dataset.shape = shape.key;
          circle.setAttribute("class", isCompany ? "company" : "outline");
          group.insertBefore(circle, group.querySelector("text"));
          existingShapes.set(shape.key, circle);
        }
        if (isCompany) {
          circle.dataset.sideIndex = String(index);
          circle.dataset.companyId = shape.companyId;
          circle.setAttribute("tabindex", "0");
          circle.setAttribute("role", "button");
          circle.setAttribute("aria-label", shape.title);
        }
        circle.removeAttribute("data-exiting");
        circle.replaceChildren();
        const title = document.createElementNS(svgNS, "title");
        title.textContent = shape.title;
        circle.append(title);
        tween(circle, "cx", shape.x);
        tween(circle, "cy", shape.y);
        tween(circle, "r", shape.r, 0);
      }
      for (const entry of frame.circles) {
        const circle = existingShapes.get(`${index}-${entry.company.id}`)!;
        const name = document.createElementNS(svgNS, "text");
        name.setAttribute("data-company-label", "");
        name.setAttribute("text-anchor", "middle");
        name.setAttribute("dominant-baseline", "middle");
        name.style.fontSize = `${fontSize}px`;
        name.textContent = entry.company.name;
        group.append(name);
        nameLabels.push({ label: name, circle, width: textContext.measureText(entry.company.name).width });
      }
      query(`[data-drawing-label="${index}"]`).textContent = legendLabels[index];
      const barLabel = query<SVGTextElement>(`[data-bar-label="${index}"]`);
      const barText = `${shortNames[index]}: ${signed(frame.change)}`;
      const lines: string[] = [];
      for (const word of barText.split(" ")) {
        const last = lines.length - 1;
        if (last < 0 || textContext.measureText(`${lines[last]} ${word}`).width > 240) lines.push(word);
        else lines[last] += ` ${word}`;
      }
      barLabel.replaceChildren();
      for (const [lineIndex, line] of lines.entries()) {
        const span = document.createElementNS(svgNS, "tspan");
        span.textContent = line;
        span.setAttribute("dy", lineIndex === 0 ? String(-(lines.length - 1) * fontSize * .6) : String(fontSize * 1.2));
        barLabel.append(span);
      }
      barLabel.style.fontSize = `${fontSize}px`;
      const falling = (frame.change ?? 0) < 0;
      barLabel.setAttribute("text-anchor", falling ? "end" : "start");
      barLabel.setAttribute("y", String(184 + index * 140));
      barLabel.setAttribute("dominant-baseline", "middle");
      const width = frame.change === null || frame.change === 0 ? 0 : Math.max(3 * unitsPerPixel, Math.abs(frame.change) / changeMaximum * barReach);
      const length = falling ? -width : width;
      const bar = query<SVGRectElement>(`[data-bar="${index}"]`);
      if (measure === "change") {
        const from = enteringChange || (!swapped && barDatasets[index] !== side.dataset.id) ? 0 : barLengths[index];
        barDatasets[index] = side.dataset.id;
        barTweens.push({ index: index as 0 | 1, bar, label: barLabel, from, to: length, targetFalling: falling });
      }
    });

    if (measure !== "change") {
      barLengths[0] = 0;
      barLengths[1] = 0;
      barDatasets[0] = null;
      barDatasets[1] = null;
      for (const index of [0, 1]) {
        const bar = query<SVGRectElement>(`[data-bar="${index}"]`);
        bar.setAttribute("x", "300");
        bar.setAttribute("width", "0");
      }
    }

    if (measure === "growth") {
      renderGrowthChart({
        svg: query<SVGSVGElement>("[data-growth-svg]"),
        readout: query<HTMLElement>("[data-growth-readout]"),
        names,
        series: [frames[0].growth, frames[1].growth],
        datasets: [sides[0].dataset.id, sides[1].dataset.id],
        view: growthView,
        drawingWidth,
        animate: animate && !reducedMotion.matches,
        entering: enteringGrowth,
      });
    }

    syncExposureIsolation();
    syncBubbleReadout(frames);
    syncPlayerPanels();
    if (measure === "size") sourcePeriod = "chosen";
    query("[data-source-period-control]").toggleAttribute("hidden", measure === "size");
    syncSourcePanels(frames);
    const missingValues = query("[data-missing]");
    missingValues.replaceChildren();
    sides.forEach((side, index) => {
      const known = new Set(totalOn(side.dataset, side.date).values.map((entry) => entry.company.id));
      const missing = side.dataset.companies.filter((company) => !known.has(company.id)).map((company) => company.name);
      const line = addText(missingValues, "p", `${shortNames[index]}: ${missing.length ? `No value in the data on ${dayLabel(side.date)} for: ${missing.join(", ")}.` : "All companies have recorded values."}`);
      line.dataset.sourceMissing = String(index);
    });
    syncSources();
    query("[data-size]").setAttribute("aria-label", `${subjectA} in blue: ${formatTotal(frames[0].total)}; ${subjectB} in orange: ${formatTotal(frames[1].total)}. Same area scale. ${comparisonLine(frames[0].total, frames[1].total, subjectA, subjectB)}`);
    // The first frame's own timestamp is the start, and progress never leaves 0..1: a frame
    // timestamp can be earlier than the call that started the animation.
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const raw = !animate || reducedMotion.matches ? 1 : (now - start) / 650;
      const progress = Math.max(0, Math.min(raw, 1));
      const eased = 1 - Math.pow(1 - progress, 3);
      for (const t of tweens) {
        const value = t.from + (t.to - t.from) * eased;
        // A radius or bar width can never be negative, even while an interrupted tween runs.
        const safe = t.attribute === "r" || t.attribute === "width" ? Math.max(0, value) : value;
        t.element.setAttribute(t.attribute, String(safe));
      }
      const placedNames: LabelBox[] = [];
      for (const { label, circle, width } of nameLabels) {
        const radius = Number(circle.getAttribute("r"));
        const x = Number(circle.getAttribute("cx"));
        const y = Number(circle.getAttribute("cy"));
        label.setAttribute("x", String(x));
        label.setAttribute("y", String(y));
        const box = { x: x - width / 2, y: y - fontSize / 2, width, height: fontSize };
        const fits = Math.hypot(width / 2, fontSize / 2) <= radius * .85;
        const visible = fits && !placedNames.some((placed) => labelsOverlap(box, placed, 4 * unitsPerPixel));
        label.style.visibility = visible ? "visible" : "hidden";
        if (visible) placedNames.push(box);
      }
      for (const bt of barTweens) {
        const len = bt.from + (bt.to - bt.from) * eased;
        barLengths[bt.index] = len;
        const neg = len < 0 || (len === 0 && bt.targetFalling);
        const absLen = Math.abs(len);
        bt.bar.setAttribute("x", String(neg ? 300 - absLen : 300));
        bt.bar.setAttribute("width", String(absLen));
        const labelX = String(300 + len + (neg ? -8 : 8) * unitsPerPixel);
        bt.label.setAttribute("text-anchor", neg ? "end" : "start");
        bt.label.setAttribute("x", labelX);
        for (const span of bt.label.querySelectorAll("tspan")) span.setAttribute("x", labelX);
      }
      if (progress < 1) animation = requestAnimationFrame(tick);
      else for (const element of root!.querySelectorAll("[data-exiting]")) element.remove();
    };
    tick(performance.now());
  }

  root.addEventListener("change", (event) => {
    const target = event.target;
    if (target instanceof HTMLSelectElement && target.hasAttribute("data-date-select")) {
      const panel = target.closest<HTMLElement>("[data-side]");
      const side = panel ? sides[Number(panel.dataset.side)] : undefined;
      if (!side || !target.value) return;
      side.pick = { kind: "date", date: target.value };
      side.date = resolveSideDate(side.dataset, side.pick) ?? side.date;
      inspected = null;
      render();
      return;
    }
    if (!(target instanceof HTMLInputElement) || !target.dataset.player) return;
    // Each side keeps its own ticked set, even when both sides show the same bubble.
    const side = sides[Number(target.dataset.side)];
    if (!side) return;
    if (!side.players) side.players = new Set(side.dataset.companies.map((company) => company.id));
    if (target.checked) side.players.add(target.dataset.player);
    else side.players.delete(target.dataset.player);
    render();
  });

  const inspectCircle = (circle: SVGCircleElement) => {
    const sideIndex = Number(circle.dataset.sideIndex);
    const companyId = circle.dataset.companyId;
    if ((sideIndex !== 0 && sideIndex !== 1) || !companyId) return;
    const same = inspected && inspected.sideIndex === sideIndex && inspected.companyId === companyId;
    inspected = same ? null : { sideIndex, companyId };
    syncBubbleReadout(sides.map((side, index) => frameFor(side, index)));
  };

  root.addEventListener("pointerenter", (event) => {
    if (event instanceof PointerEvent && event.pointerType !== "mouse") return;
    const toggle = (event.target as Element).closest<HTMLButtonElement>("[data-focus-side]");
    if (!toggle || focusedSide !== null) return;
    const index = Number(toggle.dataset.focusSide);
    if (index === 0 || index === 1) {
      hoverFocusSide = index;
      syncExposureIsolation();
    }
  }, true);

  root.addEventListener("pointerleave", (event) => {
    if (event instanceof PointerEvent && event.pointerType !== "mouse") return;
    const toggle = (event.target as Element).closest<HTMLButtonElement>("[data-focus-side]");
    if (!toggle || hoverFocusSide === null) return;
    hoverFocusSide = null;
    syncExposureIsolation();
  }, true);

  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && inspected) {
      inspected = null;
      syncBubbleReadout(sides.map((side, index) => frameFor(side, index)));
      return;
    }
    if (event.key !== "Enter" && event.key !== " ") return;
    const target = event.target;
    if (target instanceof SVGCircleElement && target.classList.contains("company")) {
      event.preventDefault();
      inspectCircle(target);
    }
  });

  root.addEventListener("click", (event) => {
    const target = event.target as Element;
    const companyCircle = target.closest<SVGCircleElement>("[data-size] .company");
    if (companyCircle) {
      inspectCircle(companyCircle);
      return;
    }
    if (target.closest("[data-size]") && inspected) {
      inspected = null;
      syncBubbleReadout(sides.map((side, index) => frameFor(side, index)));
      return;
    }
    const button = target.closest<HTMLButtonElement>("button");
    if (!button) return;
    if (button.hasAttribute("data-readout-close")) {
      inspected = null;
      syncBubbleReadout(sides.map((side, index) => frameFor(side, index)));
      return;
    }
    if (button.dataset.focusSide !== undefined) {
      const idx = Number(button.dataset.focusSide);
      if (idx === 0 || idx === 1) {
        focusedSide = focusedSide === idx ? null : idx;
        hoverFocusSide = null;
        syncExposureIsolation();
      }
      return;
    }
    if (button.dataset.open) { dialog(button.dataset.open).showModal(); return; }
    if (button.dataset.playerToggle !== undefined) {
      const side = sides[Number(button.dataset.playerToggle)];
      side.players = totalOn(selectedDataset(side), side.date).values.length > 0 ? new Set() : null;
      render();
      query<HTMLButtonElement>(`[data-player-toggle="${button.dataset.playerToggle}"]`).focus();
      return;
    }
    if (button.dataset.playerSide !== undefined) {
      playerSide = button.dataset.playerSide;
      syncPlayers();
      return;
    }
    if (button.dataset.sourcePage) {
      sourcePage += button.dataset.sourcePage === "next" ? 1 : -1;
      syncSources();
      return;
    }
    if (button.dataset.sourceSide !== undefined) {
      sourcePage = 0;
      sourceSide = button.dataset.sourceSide;
      syncSources();
      return;
    }
    if (button.dataset.sourcePeriod) {
      sourcePeriod = button.dataset.sourcePeriod;
      render(false);
      return;
    }
    if (button.dataset.bubble || button.dataset.moment) {
      const panel = button.closest<HTMLElement>("[data-side]")!;
      const side = sides[Number(panel.dataset.side)];
      if (button.dataset.bubble) {
        side.dataset = datasets.find((dataset) => dataset.id === button.dataset.bubble)!;
        side.players = null;
      }
      if (button.dataset.moment) {
        const chosen = button.dataset.moment as Moment;
        side.pick = { kind: "moment", moment: side.dataset.id === "ai" && chosen === "peak" ? "latest" : chosen };
      } else if (side.pick.kind === "date" && button.dataset.bubble) {
        side.pick = { kind: "moment", moment: "latest" };
      } else if (side.pick.kind === "moment" && side.dataset.id === "ai" && side.pick.moment === "peak") {
        side.pick = { kind: "moment", moment: "latest" };
      }
      side.date = resolveSideDate(side.dataset, side.pick) ?? moments(side.dataset).start!;
      inspected = null;
    } else if (button.hasAttribute("data-swap")) {
      sides.reverse();
      frameSlots.reverse();
      pendingSwap = true;
      if (focusedSide !== null) focusedSide = focusedSide === 0 ? 1 : 0;
      if (inspected) inspected = { ...inspected, sideIndex: inspected.sideIndex === 0 ? 1 : 0 };
    } else if (button.dataset.measure) {
      measure = button.dataset.measure as Measure;
    } else if (button.hasAttribute("data-inflation")) {
      inflation = !inflation;
    } else if (button.dataset.growthView) {
      growthView = button.dataset.growthView as GrowthView;
    } else if (button.dataset.quick) {
      const quick = button.dataset.quick;
      inspected = null;
      if (quick === "biggest") {
        for (const side of sides) {
          const top = totalOn(side.dataset, side.date).values
            .filter((entry) => entry.company.kind !== "group")
            .sort((a, b) => b.value - a.value || a.company.id.localeCompare(b.company.id))[0];
          side.players = new Set(top ? [top.company.id] : []);
        }
      } else if (quick === "housing") {
        applySidePick(sides[0], datasets[0], { kind: "moment", moment: "latest" });
        applySidePick(sides[1], datasets[2], { kind: "moment", moment: "peak" });
      } else {
        const pick0: Moment = quick === "then" ? "start" : quick === "peaks" ? "latest" : "lowest";
        const pick1: Moment = quick === "then" ? "latest" : "peak";
        applySidePick(sides[0], datasets[0], { kind: "moment", moment: pick0 });
        applySidePick(sides[1], datasets[quick === "then" ? 0 : 1], { kind: "moment", moment: pick1 });
      }
    } else {
      return;
    }
    render();
  });

  reducedMotion.addEventListener("change", () => render(false));
  window.addEventListener("resize", () => render(false));
  void document.fonts.ready.then(() => render(false));
  render(false);
}
