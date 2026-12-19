#!/usr/bin/env node
// make-icons.js — draw the deck's icon and write it in every form the app
// launchers need.
//
//   node app/make-icons.js                    write the files below
//   node app/make-icons.js --preview <dir>    also save large pictures to look at
//
// The picture is the deck's own centrepiece, the presence ring of the 夜光
// look: three arcs turning round a core, phosphor on near-black. It is drawn
// here as SVG and rendered by a Chromium-family browser, so the files do not
// depend on the machine that later shows them. At 32 px and below the ring is
// drawn heavier and without its fine parts, which do not survive that size.
//
// Written (all committed, so no installer needs a drawing tool):
//   app/icons/holon-<size>.png   16 24 32 48 64 128 256 512   (Linux)
//   app/icons/holon.ico          16 20 24 32 40 48 64 256      (Windows)
//   app/icons/holon.icns         16 … 512, with @2x            (macOS; written on a Mac only)
//   image/classes/deck-container/ambient/icons/holon-<size>.png   32 256   (the page's own copies)
//
// Needs puppeteer-core and a browser, found the way the browser tests find
// them: HOLON_PUPPETEER (default ~/pre/web/node_modules/puppeteer-core) and
// HOLON_CHROME.
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { execFileSync } = require("child_process");

const OUT = path.join(__dirname, "icons");
const PAGE_OUT = path.join(__dirname, "..", "image", "classes", "deck-container", "ambient", "icons");
const PAGE_SIZES = [32, 256];
const PNG_SIZES = [16, 24, 32, 48, 64, 128, 256, 512];
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 256];
const ICNS_SIZES = [16, 32, 128, 256, 512];     // each also at @2x, except the largest
const SMALL = 32;

// The look's own colours (ambient/themes/yako.css).
const C = { bg: "#05060c", deep: "#0a0d1a", line: "#1c2647", cy: "#36e6ff", mg: "#ff3d8b", ink: "#d9e4ff" };

// ── the picture ───────────────────────────────────────────────────────

/** An arc of a circle centred on (0,0), from angle a to angle b in degrees, clockwise from the top. */
function arc(r, a, b) {
  const at = (deg) => { const t = (deg - 90) * Math.PI / 180; return [r * Math.cos(t), r * Math.sin(t)]; };
  const [x1, y1] = at(a), [x2, y2] = at(b);
  return `M ${x1.toFixed(3)} ${y1.toFixed(3)} A ${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${x2.toFixed(3)} ${y2.toFixed(3)}`;
}

/**
 * One icon as an SVG document. `variant` is "plain" (the tile fills the
 * square: Windows, Linux) or "mac" (the tile sits inside the margin macOS
 * icons keep, with their soft shadow).
 */
function svg(size, variant) {
  const mac = variant === "mac";
  const inset = mac ? size * (100 / 1024) : 0;
  const box = size - inset * 2;
  const radius = mac ? size * (185 / 1024) : box * 0.225;
  const small = box <= SMALL;
  const u = box / 100;                                   // the drawing is laid out on a 100-unit tile
  const mid = size / 2;
  const glow = !small;
  const parts = [];

  // The tile: near-black, lit faintly from two corners as the look's page is.
  parts.push(`<rect x="${inset}" y="${inset}" width="${box}" height="${box}" rx="${radius}" fill="url(#tile)"/>`);
  if (!small) {
    parts.push(`<rect x="${inset}" y="${inset}" width="${box}" height="${box}" rx="${radius}" fill="url(#cyan)"/>`);
    parts.push(`<rect x="${inset}" y="${inset}" width="${box}" height="${box}" rx="${radius}" fill="url(#rose)"/>`);
  }

  const ring = [];
  if (small) {
    // Three heavy arcs and a core: all that reads at this size.
    for (const [a, b] of [[20, 100], [140, 220], [260, 340]]) {
      ring.push(`<path d="${arc(31, a, b)}" stroke="${C.cy}" stroke-width="11" stroke-linecap="butt" fill="none"/>`);
    }
    ring.push(`<circle r="10.5" fill="${C.mg}"/>`);
  } else {
    // The dial behind: a fine full circle and its ticks.
    ring.push(`<circle r="40.5" stroke="${C.line}" stroke-width="0.9" fill="none"/>`);
    if (box >= 128) {
      for (let i = 0; i < 60; i++) {
        const long = i % 5 === 0;
        ring.push(`<line x1="0" y1="${-(long ? 36.4 : 37.6)}" x2="0" y2="-39.2" stroke="${long ? C.cy : C.line}" stroke-opacity="${long ? 0.55 : 1}" stroke-width="${long ? 0.7 : 0.5}" transform="rotate(${i * 6})"/>`);
      }
    }
    // The outer ring: three arcs, as when the deck is listening.
    for (const [a, b] of [[14, 104], [134, 224], [254, 344]]) {
      ring.push(`<path d="${arc(31, a, b)}" stroke="${C.cy}" stroke-width="6.4" stroke-linecap="butt" fill="none"/>`);
    }
    // The inner ring, turning the other way, and the core it holds.
    for (const [a, b] of [[74, 164], [194, 284], [314, 404]]) {
      ring.push(`<path d="${arc(20.5, a, b)}" stroke="${C.ink}" stroke-opacity="0.82" stroke-width="2.2" stroke-linecap="butt" fill="none"/>`);
    }
    ring.push(`<circle r="8.6" fill="${C.mg}"/>`);
    ring.push(`<circle r="3.1" fill="#ffe3ee"/>`);
  }
  const drawn = `<g transform="translate(${mid} ${mid}) scale(${u})">${ring.join("")}</g>`;
  if (glow) parts.push(`<g filter="url(#glow)" opacity="0.9">${drawn}</g>`);
  parts.push(drawn);

  // The tube: scanlines over the picture and a darker rim, inside the tile only.
  if (box >= 128) {
    parts.push(`<rect x="${inset}" y="${inset}" width="${box}" height="${box}" rx="${radius}" fill="url(#scan)"/>`);
    parts.push(`<rect x="${inset}" y="${inset}" width="${box}" height="${box}" rx="${radius}" fill="url(#rim)"/>`);
  }
  if (box >= 48) {
    const w = Math.max(1, box / 256);
    parts.push(`<rect x="${inset + w / 2}" y="${inset + w / 2}" width="${box - w}" height="${box - w}" rx="${radius - w / 2}" fill="none" stroke="${C.cy}" stroke-opacity="0.22" stroke-width="${w}"/>`);
  }

  const pitch = Math.max(3, box / 86);
  const shadow = mac && size >= 64
    ? `<filter id="drop" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="${size * 0.012}" stdDeviation="${size * 0.014}" flood-color="#000" flood-opacity="0.38"/></filter>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
<defs>
  <linearGradient id="tile" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0d1124"/><stop offset="0.6" stop-color="${C.bg}"/><stop offset="1" stop-color="#030409"/></linearGradient>
  <radialGradient id="cyan" cx="0.2" cy="0.3" r="0.9"><stop offset="0" stop-color="${C.cy}" stop-opacity="0.16"/><stop offset="0.6" stop-color="${C.cy}" stop-opacity="0"/></radialGradient>
  <radialGradient id="rose" cx="0.9" cy="1" r="0.8"><stop offset="0" stop-color="${C.mg}" stop-opacity="0.17"/><stop offset="0.6" stop-color="${C.mg}" stop-opacity="0"/></radialGradient>
  <radialGradient id="rim" cx="0.5" cy="0.5" r="0.72"><stop offset="0.62" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.5"/></radialGradient>
  <pattern id="scan" width="${pitch}" height="${pitch}" patternUnits="userSpaceOnUse"><rect width="${pitch}" height="${pitch * 0.34}" fill="#000" fill-opacity="0.2"/></pattern>
  <filter id="glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${box * 0.022}"/></filter>
  ${shadow}
</defs>
<g${shadow ? ' filter="url(#drop)"' : ""}>${parts.join("\n")}</g>
</svg>`;
}

const pageHtml = (size, variant) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:transparent;width:${size}px;height:${size}px;overflow:hidden}svg{display:block}</style></head><body>${svg(size, variant)}</body></html>`;

// ── PNG (reading back what the browser drew) ──────────────────────────

/** Decode an 8-bit RGB or RGBA, non-interlaced PNG to { width, height, rgba }. */
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let pos = 8, width = 0, height = 0, colorType = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); colorType = data[9];
      if (data[8] !== 8 || (colorType !== 6 && colorType !== 2) || data[12] !== 0) {
        throw new Error(`unsupported PNG (depth ${data[8]}, colour type ${colorType}, interlace ${data[12]})`);
      }
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = (line[i] + add) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      out[(y * width + x) * 4] = line[x * bpp];
      out[(y * width + x) * 4 + 1] = line[x * bpp + 1];
      out[(y * width + x) * 4 + 2] = line[x * bpp + 2];
      out[(y * width + x) * 4 + 3] = bpp === 4 ? line[x * bpp + 3] : 255;
    }
    prev = line;
  }
  return { width, height, rgba: out };
}

// ── ICO ───────────────────────────────────────────────────────────────

/** One image as Windows stores the small sizes: a 32-bit bitmap and its 1-bit mask. */
function icoBitmap({ width, height, rgba }) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(width, 4);
  header.writeInt32LE(height * 2, 8);                    // colour rows + mask rows
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(width * height * 4, 20);
  const pixels = Buffer.alloc(width * height * 4);
  const maskStride = Math.ceil(width / 32) * 4;
  const mask = Buffer.alloc(maskStride * height);
  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * width * 4;            // rows are stored bottom-up
    for (let x = 0; x < width; x++) {
      const r = rgba[src + x * 4], g = rgba[src + x * 4 + 1], b = rgba[src + x * 4 + 2], a = rgba[src + x * 4 + 3];
      const d = (y * width + x) * 4;
      pixels[d] = b; pixels[d + 1] = g; pixels[d + 2] = r; pixels[d + 3] = a;
      if (a === 0) mask[y * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return Buffer.concat([header, pixels, mask]);
}

/** An .ico from [{ size, png }]: bitmaps below 256 px, PNG at 256 — the layout every Windows reads. */
function buildIco(images) {
  const entries = images.map(({ size, png }) => ({ size, data: size >= 256 ? png : icoBitmap(decodePng(png)) }));
  const dir = Buffer.alloc(6 + entries.length * 16);
  dir.writeUInt16LE(0, 0); dir.writeUInt16LE(1, 2); dir.writeUInt16LE(entries.length, 4);
  let offset = dir.length;
  entries.forEach((e, i) => {
    const at = 6 + i * 16;
    dir[at] = e.size >= 256 ? 0 : e.size;
    dir[at + 1] = e.size >= 256 ? 0 : e.size;
    dir.writeUInt16LE(1, at + 4);
    dir.writeUInt16LE(32, at + 6);
    dir.writeUInt32LE(e.data.length, at + 8);
    dir.writeUInt32LE(offset, at + 12);
    offset += e.data.length;
  });
  return Buffer.concat([dir, ...entries.map((e) => e.data)]);
}

// ── go ────────────────────────────────────────────────────────────────

const first = (...names) => names.filter(Boolean).map((n) => n.replace(/^~/, os.homedir())).find((n) => fs.existsSync(n)) || null;

async function main() {
  const previewAt = process.argv.indexOf("--preview");
  const previewDir = previewAt > -1 ? process.argv[previewAt + 1] : null;
  const lib = first(process.env.HOLON_PUPPETEER, "~/pre/web/node_modules/puppeteer-core");
  const chrome = first(process.env.HOLON_CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome");
  if (!lib) throw new Error("puppeteer-core was not found (set HOLON_PUPPETEER)");
  if (!chrome) throw new Error("no Chromium-family browser was found (set HOLON_CHROME)");
  const browser = await require(lib).launch({ executablePath: chrome, headless: "new", args: ["--no-first-run"] });

  const render = async (size, variant) => {
    const page = await browser.newPage();
    try {
      await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
      await page.setContent(pageHtml(size, variant), { waitUntil: "load" });
      return Buffer.from(await page.screenshot({ type: "png", omitBackground: true }));
    } finally {
      await page.close();
    }
  };

  try {
    fs.mkdirSync(OUT, { recursive: true });
    for (const size of PNG_SIZES) fs.writeFileSync(path.join(OUT, `holon-${size}.png`), await render(size, "plain"));
    console.log(`PNG  ${PNG_SIZES.join(" ")}  -> app/icons/holon-<size>.png`);
    // The page carries the icon too (a browser's tab, and the window a
    // Chromium-family browser gives the deck): the dashboard server serves
    // its own copies, since only its folder goes into the deck's image.
    fs.mkdirSync(PAGE_OUT, { recursive: true });
    for (const size of PAGE_SIZES) fs.copyFileSync(path.join(OUT, `holon-${size}.png`), path.join(PAGE_OUT, `holon-${size}.png`));
    console.log(`PAGE ${PAGE_SIZES.join(" ")}  -> image/classes/deck-container/ambient/icons/holon-<size>.png`);

    const ico = [];
    for (const size of ICO_SIZES) ico.push({ size, png: await render(size, "plain") });
    fs.writeFileSync(path.join(OUT, "holon.ico"), buildIco(ico));
    console.log(`ICO  ${ICO_SIZES.join(" ")}  -> app/icons/holon.ico`);

    if (process.platform === "darwin") {
      const set = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "holon-iconset-")), "AppIcon.iconset");
      fs.mkdirSync(set);
      for (const size of ICNS_SIZES) {
        fs.writeFileSync(path.join(set, `icon_${size}x${size}.png`), await render(size, "mac"));
        if (size < 512) fs.writeFileSync(path.join(set, `icon_${size}x${size}@2x.png`), await render(size * 2, "mac"));
      }
      execFileSync("iconutil", ["-c", "icns", set, "-o", path.join(OUT, "holon.icns")]);
      fs.rmSync(path.dirname(set), { recursive: true, force: true });
      console.log(`ICNS ${ICNS_SIZES.join(" ")} -> app/icons/holon.icns`);
    } else {
      console.log("ICNS skipped: iconutil is a macOS tool. Run this on a Mac to refresh the macOS icon.");
    }

    if (previewDir) {
      fs.mkdirSync(previewDir, { recursive: true });
      fs.writeFileSync(path.join(previewDir, "plain-512.png"), await render(512, "plain"));
      fs.writeFileSync(path.join(previewDir, "mac-512.png"), await render(512, "mac"));
      for (const size of [16, 24, 32, 48, 64, 128]) fs.writeFileSync(path.join(previewDir, `plain-${size}.png`), await render(size, "plain"));
      // The small sizes side by side on light and dark, enlarged, to judge them by eye.
      const strip = (bg) => `<div style="background:${bg};padding:24px;display:flex;gap:28px;align-items:flex-end">` +
        [16, 24, 32, 48, 64, 128].map((s) => `<div>${svg(s, "plain")}</div>`).join("") +
        [16, 32].map((s) => `<div style="width:${s * 6}px;height:${s * 6}px"><div style="transform:scale(6);transform-origin:0 0;image-rendering:pixelated">${svg(s, "plain")}</div></div>`).join("") + "</div>";
      const page = await browser.newPage();
      await page.setViewport({ width: 900, height: 620, deviceScaleFactor: 1 });
      await page.setContent(`<body style="margin:0">${strip("#f2f2f4")}${strip("#1b1d24")}</body>`);
      fs.writeFileSync(path.join(previewDir, "sizes.png"), Buffer.from(await page.screenshot({ type: "png" })));
      await page.close();
      console.log(`previews -> ${previewDir}`);
    }
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  main().catch((err) => { console.error("make-icons: " + err.message); process.exit(1); });
}

module.exports = { svg, buildIco, decodePng, icoBitmap, PNG_SIZES, ICO_SIZES, PAGE_SIZES };
