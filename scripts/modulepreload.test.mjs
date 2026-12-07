import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { collectPreloads, datasetModulePreload, injectModulePreloads } from "./modulepreload.mjs";

const EXPLORE_ENTRY = "_astro/ExplorePage.astro_astro_type_script_index_0_lang.BT4dB5Gt.js";
const COMPARE_ENTRY = "_astro/ComparePage.astro_astro_type_script_index_0_lang.BgZCWRf2.js";
const DATA_STATE = "_astro/data-state.CnBBcN6_.js";
const VISIT = "_astro/visit.hJuubq_5.js";
const AI_CHUNK = "_astro/ai.DNzgTnHa.js";
const DOTCOM_CHUNK = "_astro/dotcom.B1Y-2-e7.js";
const HOUSING_CHUNK = "_astro/housing.BT88sZvw.js";
const AI_VALUES = "_astro/values.DKRw63wl.js";
const DOTCOM_VALUES = "_astro/values.mCSZQC4m.js";
const HOUSING_VALUES = "_astro/values.Cu_BUt-_.js";

function createGraph() {
  return {
    imports: new Map([
      [EXPLORE_ENTRY, [DATA_STATE, VISIT]],
      [VISIT, [DATA_STATE]],
      [DATA_STATE, []],
      [AI_CHUNK, [AI_VALUES, DATA_STATE]],
      [DOTCOM_CHUNK, [DOTCOM_VALUES, DATA_STATE]],
      [HOUSING_CHUNK, [HOUSING_VALUES, DATA_STATE]],
      [AI_VALUES, []],
      [DOTCOM_VALUES, []],
      [HOUSING_VALUES, []],
      [COMPARE_ENTRY, [AI_VALUES, DOTCOM_VALUES, HOUSING_VALUES, VISIT, DATA_STATE]],
    ]),
    datasetChunks: new Map([
      ["ai", AI_CHUNK],
      ["dotcom", DOTCOM_CHUNK],
      ["housing", HOUSING_CHUNK],
    ]),
  };
}

function makeExploreHtml({ datasetAttr = 'data-dataset="ai"', scriptTag = `<script type="module" src="/${EXPLORE_ENTRY}"></script>` } = {}) {
  return [
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Bubble</title>',
    '<style>body{margin:0}</style>',
    '<link rel="stylesheet" href="/_astro/ExplorePage.Cf0ZUp5R.css">',
    '<style>.extra{display:block}</style>',
    "</head>",
    `<body data-mode="explore" ${datasetAttr} data-story-enabled="true">`,
    '<script type="module">var e=document.querySelector(".phone-page-picker");</script>',
    '<script type="application/json" data-story-chapters>[{"title":"Test"}]</script>',
    scriptTag,
    "</body></html>",
  ].join("");
}

function makeCompareHtml() {
  return [
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Compare | Bubble</title>',
    '<link rel="stylesheet" href="/_astro/compare.vQe9yJg-.css">',
    "</head><body>",
    '<script type="module">var picker=1;</script>',
    `<script type="module" src="/${COMPARE_ENTRY}"></script>`,
    "</body></html>",
  ].join("");
}

function make404Html() {
  return [
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Page not found | Bubble</title>',
    '<link rel="stylesheet" href="/_astro/compare.vQe9yJg-.css">',
    "</head><body><main><h1>Page not found</h1></main></body></html>",
  ].join("");
}

test("AI Explore page preloads entry graph, ai dataset chunk, and ai values while excluding dotcom and housing", () => {
  const graph = createGraph();
  const html = makeExploreHtml({ datasetAttr: 'data-dataset="ai"' });
  const preloads = collectPreloads(html, graph);

  assert.deepEqual(preloads, [
    `/${EXPLORE_ENTRY}`,
    `/${AI_CHUNK}`,
    `/${DATA_STATE}`,
    `/${VISIT}`,
    `/${AI_VALUES}`,
  ]);

  const output = injectModulePreloads(html, preloads);
  const stylesheetIdx = output.indexOf('<link rel="stylesheet" href="/_astro/ExplorePage.Cf0ZUp5R.css">');
  const firstPreloadIdx = output.indexOf('<link rel="modulepreload"');
  const headCloseIdx = output.indexOf("</head>");

  assert.ok(stylesheetIdx !== -1);
  assert.ok(firstPreloadIdx > stylesheetIdx);
  assert.ok(firstPreloadIdx < headCloseIdx);
  assert.equal(
    output.slice(firstPreloadIdx, headCloseIdx),
    preloads.map((href) => `<link rel="modulepreload" href="${href}">`).join(""),
  );
  assert.equal(output.includes(DOTCOM_CHUNK), false);
  assert.equal(output.includes(HOUSING_CHUNK), false);
  assert.equal(output.includes(DOTCOM_VALUES), false);
  assert.equal(output.includes(HOUSING_VALUES), false);
});

test("dotcom and housing Explore pages preload only their own dataset chunk and static imports", () => {
  const graph = createGraph();

  const dotcomHtml = makeExploreHtml({ datasetAttr: 'data-dataset="dotcom"' });
  const dotcomPreloads = collectPreloads(dotcomHtml, graph);
  assert.deepEqual(dotcomPreloads, [
    `/${EXPLORE_ENTRY}`,
    `/${DOTCOM_CHUNK}`,
    `/${DATA_STATE}`,
    `/${VISIT}`,
    `/${DOTCOM_VALUES}`,
  ]);
  const dotcomOut = injectModulePreloads(dotcomHtml, dotcomPreloads);
  assert.equal(dotcomOut.includes(AI_CHUNK), false);
  assert.equal(dotcomOut.includes(HOUSING_CHUNK), false);
  assert.equal(dotcomOut.includes(AI_VALUES), false);
  assert.equal(dotcomOut.includes(HOUSING_VALUES), false);

  const housingHtml = makeExploreHtml({ datasetAttr: 'data-dataset="housing"' });
  const housingPreloads = collectPreloads(housingHtml, graph);
  assert.deepEqual(housingPreloads, [
    `/${EXPLORE_ENTRY}`,
    `/${HOUSING_CHUNK}`,
    `/${DATA_STATE}`,
    `/${VISIT}`,
    `/${HOUSING_VALUES}`,
  ]);
  const housingOut = injectModulePreloads(housingHtml, housingPreloads);
  assert.equal(housingOut.includes(AI_CHUNK), false);
  assert.equal(housingOut.includes(DOTCOM_CHUNK), false);
  assert.equal(housingOut.includes(AI_VALUES), false);
  assert.equal(housingOut.includes(DOTCOM_VALUES), false);
});

test("Compare page preloads its entry chunk and static imports without dataset chunks", () => {
  const graph = createGraph();
  const html = makeCompareHtml();
  const preloads = collectPreloads(html, graph);

  assert.deepEqual(preloads, [
    `/${COMPARE_ENTRY}`,
    `/${AI_VALUES}`,
    `/${DOTCOM_VALUES}`,
    `/${HOUSING_VALUES}`,
    `/${VISIT}`,
    `/${DATA_STATE}`,
  ]);

  const output = injectModulePreloads(html, preloads);
  assert.ok(output.includes(`<link rel="modulepreload" href="/${COMPARE_ENTRY}">`));
  assert.equal(output.includes(AI_CHUNK), false);
  assert.equal(output.includes(DOTCOM_CHUNK), false);
  assert.equal(output.includes(HOUSING_CHUNK), false);
});

test("404 page without external module script returns HTML unchanged", () => {
  const graph = createGraph();
  const html = make404Html();
  const preloads = collectPreloads(html, graph);

  assert.deepEqual(preloads, []);
  assert.equal(injectModulePreloads(html, preloads), html);
});

test("injectModulePreloads is idempotent and skips already-present preloads", () => {
  const graph = createGraph();
  const html = makeExploreHtml({ datasetAttr: 'data-dataset="ai"' });
  const preloads = collectPreloads(html, graph);

  const once = injectModulePreloads(html, preloads);
  const twice = injectModulePreloads(once, preloads);
  assert.equal(twice, once);

  const withPreexistingUnquoted = html.replace(
    "</head>",
    `<link href=/${AI_CHUNK} rel=modulepreload></head>`,
  );
  const injected = injectModulePreloads(withPreexistingUnquoted, preloads);
  assert.equal(injected.match(new RegExp(AI_CHUNK.replace(".", "\\."), "g"))?.length, 1);
  assert.ok(injected.includes(`<link rel="modulepreload" href="/${EXPLORE_ENTRY}">`));
});

test("handles quoted and unquoted HTML attributes while ignoring inline, external, and non-module scripts", () => {
  const graph = createGraph();

  const unquotedHtml = makeExploreHtml({
    datasetAttr: "data-dataset=ai",
    scriptTag: [
      '<script type=module>const decoy = "<script type=module src=/_astro/decoy.js></script>";</script>',
      '<script type="module" src="https://cdn.example.com/_astro/external.js"></script>',
      '<script src="/_astro/classic.js"></script>',
      `<script src=/${EXPLORE_ENTRY} type=module></script>`,
    ].join(""),
  });
  const unquotedPreloads = collectPreloads(unquotedHtml, graph);
  assert.deepEqual(unquotedPreloads, [
    `/${EXPLORE_ENTRY}`,
    `/${AI_CHUNK}`,
    `/${DATA_STATE}`,
    `/${VISIT}`,
    `/${AI_VALUES}`,
  ]);

  const quotedHtml = makeExploreHtml({
    datasetAttr: 'data-dataset="ai"',
    scriptTag: `<script type="module" src="/${EXPLORE_ENTRY}"></script>`,
  });
  assert.deepEqual(collectPreloads(quotedHtml, graph), unquotedPreloads);
});

test("ignores decoy </head> inside head comments, styles, and scripts when injecting preloads", () => {
  const html = [
    '<!DOCTYPE html><html><head>',
    '<!-- decoy </head> in comment -->',
    '<style>/* </head> */</style>',
    '<script>const s = "</head>";</script>',
    '</head><body data-dataset="ai"><script type="module" src="/_astro/entry.js"></script></body></html>',
  ].join("");
  const out = injectModulePreloads(html, ["/_astro/entry.js"]);
  assert.ok(out.endsWith('<link rel="modulepreload" href="/_astro/entry.js"></head><body data-dataset="ai"><script type="module" src="/_astro/entry.js"></script></body></html>'));
});

test("normalizes bare static import filenames and deduplicates cycles", () => {
  const graph = {
    imports: new Map([
      ["_astro/entry.js", ["shared.js", "./cycle.js"]],
      ["_astro/shared.js", ["_astro/cycle.js"]],
      ["_astro/cycle.js", ["entry.js"]],
    ]),
    datasetChunks: new Map(),
  };

  const html = '<head></head><body><script type="module" src="/_astro/entry.js"></script></body>';
  assert.deepEqual(collectPreloads(html, graph), [
    "/_astro/entry.js",
    "/_astro/shared.js",
    "/_astro/cycle.js",
  ]);
});

test("datasetModulePreload integration captures client bundle graph and rewrites built HTML recursively", async () => {
  const integration = datasetModulePreload();
  assert.equal(integration.name, "dataset-modulepreload");

  let registeredViteConfig;
  integration.hooks["astro:config:setup"]({
    updateConfig(cfg) {
      registeredViteConfig = cfg;
    },
  });

  const plugin = registeredViteConfig.vite.plugins[0];
  assert.equal(plugin.apply, "build");

  const clientBundle = {
    [EXPLORE_ENTRY]: {
      type: "chunk",
      fileName: EXPLORE_ENTRY,
      imports: [DATA_STATE, VISIT],
      modules: { "/repo/src/scripts/explore.ts": {} },
    },
    [COMPARE_ENTRY]: {
      type: "chunk",
      fileName: COMPARE_ENTRY,
      imports: [AI_VALUES, DOTCOM_VALUES, HOUSING_VALUES, VISIT, DATA_STATE],
      modules: { "/repo/src/scripts/compare.ts": {} },
    },
    [AI_CHUNK]: {
      type: "chunk",
      fileName: AI_CHUNK,
      imports: [AI_VALUES, DATA_STATE],
      modules: { "C:\\repo\\src\\lib\\datasets\\ai.ts": {} },
    },
    [DOTCOM_CHUNK]: {
      type: "chunk",
      fileName: DOTCOM_CHUNK,
      imports: [DOTCOM_VALUES, DATA_STATE],
      modules: { "/repo/src/lib/datasets/dotcom.ts": {} },
    },
    [HOUSING_CHUNK]: {
      type: "chunk",
      fileName: HOUSING_CHUNK,
      imports: [HOUSING_VALUES, DATA_STATE],
      modules: { "/repo/src/lib/datasets/housing.ts": {} },
    },
    [DATA_STATE]: { type: "chunk", fileName: DATA_STATE, imports: [], modules: {} },
    [VISIT]: { type: "chunk", fileName: VISIT, imports: [DATA_STATE], modules: {} },
    [AI_VALUES]: { type: "chunk", fileName: AI_VALUES, imports: [], modules: {} },
    [DOTCOM_VALUES]: { type: "chunk", fileName: DOTCOM_VALUES, imports: [], modules: {} },
    [HOUSING_VALUES]: { type: "chunk", fileName: HOUSING_VALUES, imports: [], modules: {} },
    "_astro/ExplorePage.Cf0ZUp5R.css": { type: "asset", fileName: "_astro/ExplorePage.Cf0ZUp5R.css" },
  };

  plugin.generateBundle.call({ environment: { name: "client" } }, {}, clientBundle);

  plugin.generateBundle.call(
    { environment: { name: "ssr" } },
    {},
    {
      "_astro/ssr-only.js": {
        type: "chunk",
        fileName: "_astro/ssr-only.js",
        imports: [],
        modules: { "/repo/src/lib/datasets/ai.ts": {} },
      },
    },
  );

  const dir = mkdtempSync(join(tmpdir(), "aibubble-modulepreload-"));
  try {
    mkdirSync(join(dir, "past", "dotcom"), { recursive: true });
    mkdirSync(join(dir, "past", "housing"), { recursive: true });
    mkdirSync(join(dir, "compare"), { recursive: true });

    const aiPath = join(dir, "index.html");
    const dotcomPath = join(dir, "past", "dotcom", "index.html");
    const housingPath = join(dir, "past", "housing", "index.html");
    const comparePath = join(dir, "compare", "index.html");
    const notFoundPath = join(dir, "404.html");

    writeFileSync(aiPath, makeExploreHtml({ datasetAttr: 'data-dataset="ai"' }));
    writeFileSync(dotcomPath, makeExploreHtml({ datasetAttr: "data-dataset=dotcom" }));
    writeFileSync(housingPath, makeExploreHtml({ datasetAttr: 'data-dataset="housing"' }));
    writeFileSync(comparePath, makeCompareHtml());
    const original404 = make404Html();
    writeFileSync(notFoundPath, original404);

    await integration.hooks["astro:build:done"]({ dir: pathToFileURL(dir) });

    const aiOut = readFileSync(aiPath, "utf8");
    assert.ok(aiOut.includes(`<link rel="modulepreload" href="/${AI_CHUNK}">`));
    assert.ok(aiOut.includes(`<link rel="modulepreload" href="/${AI_VALUES}">`));
    assert.equal(aiOut.includes(DOTCOM_CHUNK), false);
    assert.equal(aiOut.includes(HOUSING_CHUNK), false);

    const dotcomOut = readFileSync(dotcomPath, "utf8");
    assert.ok(dotcomOut.includes(`<link rel="modulepreload" href="/${DOTCOM_CHUNK}">`));
    assert.ok(dotcomOut.includes(`<link rel="modulepreload" href="/${DOTCOM_VALUES}">`));
    assert.equal(dotcomOut.includes(AI_CHUNK), false);
    assert.equal(dotcomOut.includes(HOUSING_CHUNK), false);

    const housingOut = readFileSync(housingPath, "utf8");
    assert.ok(housingOut.includes(`<link rel="modulepreload" href="/${HOUSING_CHUNK}">`));
    assert.ok(housingOut.includes(`<link rel="modulepreload" href="/${HOUSING_VALUES}">`));
    assert.equal(housingOut.includes(AI_CHUNK), false);
    assert.equal(housingOut.includes(DOTCOM_CHUNK), false);

    const compareOut = readFileSync(comparePath, "utf8");
    assert.ok(compareOut.includes(`<link rel="modulepreload" href="/${COMPARE_ENTRY}">`));
    assert.ok(compareOut.includes(`<link rel="modulepreload" href="/${AI_VALUES}">`));
    assert.equal(compareOut.includes(AI_CHUNK), false);

    assert.equal(readFileSync(notFoundPath, "utf8"), original404);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
