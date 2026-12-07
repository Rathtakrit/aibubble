import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const SIZES = [16, 32];
const HEADER_SIZE = 6;
const ENTRY_SIZE = 16;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const svgPath = resolve(root, "public/favicon.svg");
const icoPath = resolve(root, "public/favicon.ico");

async function launchBrowser() {
  try {
    return await chromium.launch();
  } catch {
    return await chromium.launch({ channel: "chrome" });
  }
}

async function renderSizes(svgMarkup, sizes) {
  const dataUri = `data:image/svg+xml;base64,${Buffer.from(svgMarkup, "utf8").toString("base64")}`;
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    const frames = [];
    for (const size of sizes) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(
        `<!doctype html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden;"><img src="${dataUri}" width="${size}" height="${size}" style="display:block;" /></body></html>`,
        { waitUntil: "load" },
      );
      const png = await page.screenshot({ omitBackground: true });
      frames.push({ size, png });
    }
    return frames;
  } finally {
    await browser.close();
  }
}

function packIco(frames) {
  const directorySize = HEADER_SIZE + ENTRY_SIZE * frames.length;
  const totalBytes = directorySize + frames.reduce((sum, frame) => sum + frame.png.length, 0);
  const out = Buffer.alloc(totalBytes);

  out.writeUInt16LE(0, 0); // Reserved
  out.writeUInt16LE(1, 2); // Type: 1 = ICO
  out.writeUInt16LE(frames.length, 4);

  let offset = directorySize;
  frames.forEach(({ size, png }, index) => {
    const entryOffset = HEADER_SIZE + index * ENTRY_SIZE;
    out.writeUInt8(size >= 256 ? 0 : size, entryOffset);
    out.writeUInt8(size >= 256 ? 0 : size, entryOffset + 1);
    out.writeUInt8(0, entryOffset + 2); // Palette size (0 for PNG / >= 8bpp)
    out.writeUInt8(0, entryOffset + 3); // Reserved
    out.writeUInt16LE(1, entryOffset + 4); // Color planes
    out.writeUInt16LE(32, entryOffset + 6); // Bits per pixel
    out.writeUInt32LE(png.length, entryOffset + 8);
    out.writeUInt32LE(offset, entryOffset + 12);
    png.copy(out, offset);
    offset += png.length;
  });

  return out;
}

const svg = readFileSync(svgPath, "utf8");
const frames = await renderSizes(svg, SIZES);
const ico = packIco(frames);
writeFileSync(icoPath, ico);
console.log(`Wrote ${icoPath} (${ico.length} bytes, sizes: ${SIZES.join(", ")})`);
