import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const HTML_TOKEN_RE =
  /<!--[\s\S]*?-->|<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>[\s\S]*?<\/script>|<style\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/style>|<(\/?[a-zA-Z][^\s/>]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const ATTR_RE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const DATASET_MODULE_RE = /\/src\/lib\/datasets\/(ai|dotcom|housing)\.ts$/;

function getAttr(attrs, targetName) {
  const lowerTarget = targetName.toLowerCase();
  for (const match of attrs.matchAll(ATTR_RE)) {
    if (match[1].toLowerCase() === lowerTarget) {
      return match[2] ?? match[3] ?? match[4] ?? "";
    }
  }
  return undefined;
}

function escapeHtmlAttr(value) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

function stripLeadingSlashes(path) {
  return path.replace(/^\/+/, "");
}

function scanHtml(html) {
  const entryChunks = [];
  const existingPreloads = new Set();
  let dataset;
  let headCloseIndex = -1;

  for (const match of html.matchAll(HTML_TOKEN_RE)) {
    const scriptAttrs = match[1];
    if (scriptAttrs !== undefined) {
      if (getAttr(scriptAttrs, "type")?.toLowerCase() === "module") {
        const src = getAttr(scriptAttrs, "src");
        if (src?.startsWith("/_astro/")) {
          entryChunks.push(stripLeadingSlashes(src));
        }
      }
      continue;
    }

    const rawTagName = match[2];
    if (!rawTagName) continue;
    const tagName = rawTagName.toLowerCase();
    const attrs = match[3] ?? "";

    if (tagName === "body" && dataset === undefined) {
      dataset = getAttr(attrs, "data-dataset");
    } else if (tagName === "link") {
      const rel = getAttr(attrs, "rel");
      if (rel && rel.toLowerCase().split(/\s+/).includes("modulepreload")) {
        const href = getAttr(attrs, "href");
        if (href) existingPreloads.add(href);
      }
    } else if (tagName === "/head" && headCloseIndex === -1) {
      headCloseIndex = match.index;
    }
  }

  return { entryChunks, dataset, existingPreloads, headCloseIndex };
}

function normalizeImportTarget(specifier, fromChunk, importsMap) {
  if (!specifier || /^https?:\/\//i.test(specifier)) return undefined;
  const clean = stripLeadingSlashes(specifier);
  if (importsMap?.has(clean)) return clean;
  if (clean.startsWith("./") || clean.startsWith("../")) {
    return posix.normalize(posix.join(posix.dirname(fromChunk), clean));
  }
  if (!clean.includes("/")) {
    const baseDir = posix.dirname(fromChunk);
    return baseDir === "." ? clean : posix.join(baseDir, clean);
  }
  return clean;
}

export function collectPreloads(html, graph) {
  const importsMap = graph?.imports;
  const { entryChunks, dataset } = scanHtml(html);
  const seeds = [...entryChunks];
  const datasetChunk = dataset ? graph?.datasetChunks?.get(dataset) : undefined;
  if (datasetChunk) {
    seeds.push(datasetChunk);
  }

  const visited = new Set();
  const queue = [];
  const enqueue = (chunk) => {
    if (!chunk) return;
    const key = stripLeadingSlashes(chunk);
    if (!key || visited.has(key)) return;
    visited.add(key);
    queue.push(key);
  };

  for (const seed of seeds) {
    enqueue(seed);
  }

  const preloads = [];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    preloads.push(`/${current}`);
    const deps = importsMap?.get(current);
    if (!deps) continue;
    for (const dep of deps) {
      enqueue(normalizeImportTarget(dep, current, importsMap));
    }
  }
  return preloads;
}

export function injectModulePreloads(html, hrefs) {
  if (!hrefs || hrefs.length === 0) return html;
  const { existingPreloads, headCloseIndex } = scanHtml(html);
  if (headCloseIndex === -1) return html;
  const seen = new Set();
  const tags = [];
  for (const href of hrefs) {
    if (!href || existingPreloads.has(href) || seen.has(href)) continue;
    seen.add(href);
    tags.push(`<link rel="modulepreload" href="${escapeHtmlAttr(href)}">`);
  }
  if (tags.length === 0) return html;
  return `${html.slice(0, headCloseIndex)}${tags.join("")}${html.slice(headCloseIndex)}`;
}

async function findHtmlFiles(dirPath) {
  const entries = await readdir(dirPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...await findHtmlFiles(fullPath));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".html")) {
      files.push(fullPath);
    }
  }
  return files;
}

export function datasetModulePreload() {
  const graph = {
    imports: new Map(),
    datasetChunks: new Map(),
  };

  return {
    name: "dataset-modulepreload",
    hooks: {
      "astro:config:setup"({ updateConfig }) {
        updateConfig({
          vite: {
            plugins: [
              {
                name: "dataset-modulepreload-vite",
                apply: "build",
                applyToEnvironment(environment) {
                  return environment.name === "client";
                },
                generateBundle(_options, bundle) {
                  if (this.environment && this.environment.name !== "client") return;
                  graph.imports.clear();
                  graph.datasetChunks.clear();
                  for (const item of Object.values(bundle)) {
                    if (item?.type !== "chunk" || !item.fileName?.startsWith("_astro/")) continue;
                    graph.imports.set(item.fileName, [...(item.imports ?? [])]);
                    for (const moduleId of Object.keys(item.modules ?? {})) {
                      const match = DATASET_MODULE_RE.exec(moduleId.replace(/\\/g, "/"));
                      if (match) {
                        graph.datasetChunks.set(match[1], item.fileName);
                      }
                    }
                  }
                },
              },
            ],
          },
        });
      },
      async "astro:build:done"({ dir }) {
        const outDir = dir instanceof URL || (typeof dir === "string" && dir.startsWith("file://"))
          ? fileURLToPath(dir)
          : dir;
        const htmlFiles = await findHtmlFiles(outDir);
        await Promise.all(
          htmlFiles.map(async (filePath) => {
            const html = await readFile(filePath, "utf8");
            const preloads = collectPreloads(html, graph);
            const nextHtml = injectModulePreloads(html, preloads);
            if (nextHtml !== html) {
              await writeFile(filePath, nextHtml, "utf8");
            }
          }),
        );
      },
    },
  };
}
