import { crc32, deflateSync, inflateSync } from 'node:zlib';
import type { BuiltRegion } from '../../micro/types.ts';
import type { Rgb } from '../drawing.ts';
import { picture, picturePng } from '../picture.ts';
import type { Picture } from '../picture.ts';
import type { WorkshopDiagnostics } from './types.ts';

export interface SchematicRenderOptions {
  neighbors?: readonly BuiltRegion[];
  scale?: number;
  maxSide?: number;
}

/** Render a fast deterministic schematic PNG of a built region (and optional neighbours). */
export function renderSchematicPng(
  built: BuiltRegion,
  options: SchematicRenderOptions = {},
): { png: Uint8Array; width: number; height: number; scale: number } {
  const results = options.neighbors?.length ? [built, ...options.neighbors] : [built];
  const pic = picture(results, {
    ...(options.neighbors?.length ? { region: built.brief.id } : {}),
    ...(options.scale !== undefined ? { scale: options.scale } : {}),
    ...(options.maxSide !== undefined ? { maxSide: options.maxSide } : {}),
  });
  return { png: picturePng(pic), width: pic.width, height: pic.height, scale: pic.scale };
}

function thickSegmentRing(x0: number, y0: number, x1: number, y1: number, halfWidth: number): number[] {
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) {
    return [
      x0 - halfWidth, y0 - halfWidth,
      x0 + halfWidth, y0 - halfWidth,
      x0 + halfWidth, y0 + halfWidth,
      x0 - halfWidth, y0 + halfWidth,
    ];
  }
  const nx = (-dy / len) * halfWidth;
  const ny = (dx / len) * halfWidth;
  return [
    x0 + nx, y0 + ny,
    x1 + nx, y1 + ny,
    x1 - nx, y1 - ny,
    x0 - nx, y0 - ny,
  ];
}

function diamondRing(cx: number, cy: number, r: number): number[] {
  return [cx, cy - r, cx + r, cy, cx, cy + r, cx - r, cy];
}

/**
 * Render a diagnostic overlay PNG over the base schematic:
 * - Free fill rectangles (amber translucent)
 * - Sampled portal routes (green)
 * - Thorough / recovered mesh routes (magenta)
 * - Failed portal stands (red diamonds)
 * - Unreachable loot sites (crimson diamonds)
 */
export function renderDiagnosticPng(
  built: BuiltRegion,
  diagnostics: WorkshopDiagnostics,
  options: SchematicRenderOptions = {},
): { png: Uint8Array; width: number; height: number; scale: number; legend: Picture['legend'] } {
  const results = options.neighbors?.length ? [built, ...options.neighbors] : [built];
  const pic = picture(results, {
    ...(options.neighbors?.length ? { region: built.brief.id } : {}),
    ...(options.scale !== undefined ? { scale: options.scale } : {}),
    ...(options.maxSide !== undefined ? { maxSide: options.maxSide } : {}),
  });
  const cellSize = built.brief.cellSize;
  const toPxX = (wx: number) => (wx / cellSize - pic.origin.x) * pic.scale;
  const toPxY = (wy: number) => (wy / cellSize - pic.origin.y) * pic.scale;

  // 1. Free fill rectangles
  const fillAmber: Rgb = [245, 158, 11];
  for (const r of diagnostics.fill.rectangles) {
    const x0 = (r.x - pic.origin.x) * pic.scale;
    const y0 = (r.y - pic.origin.y) * pic.scale;
    const x1 = x0 + r.w * pic.scale;
    const y1 = y0 + r.h * pic.scale;
    pic.shapes.push({ fill: fillAmber, alpha: 0.2, rings: [[x0, y0, x1, y0, x1, y1, x0, y1]] });
  }
  if (diagnostics.fill.rectangles.length) {
    pic.legend.push({ label: 'free-fill-rect', colour: '#f59e0b' });
  }

  // 2. Routes (green for direct/grid, bright magenta for thorough mesh recovery)
  const routeGreen: Rgb = [16, 185, 129];
  const routeMagenta: Rgb = [217, 70, 239];
  let drewGreen = false, drewMagenta = false;
  for (const route of diagnostics.routes.items) {
    const isRecovered = route.search === 'mesh';
    const color = isRecovered ? routeMagenta : routeGreen;
    const hw = Math.max(1.5, pic.scale * (isRecovered ? 0.16 : 0.11));
    for (let i = 1; i < route.points.length; i++) {
      const a = route.points[i - 1]!, b = route.points[i]!;
      pic.shapes.push({
        fill: color,
        alpha: 0.9,
        rings: [thickSegmentRing(toPxX(a.x), toPxY(a.y), toPxX(b.x), toPxY(b.y), hw)],
      });
    }
    if (isRecovered) drewMagenta = true; else drewGreen = true;
  }
  if (drewGreen) pic.legend.push({ label: 'route-sampled', colour: '#10b981' });
  if (drewMagenta) pic.legend.push({ label: 'route-thorough-recovered', colour: '#d946ef' });

  // 3. Failed portal stands (sampled failures in orange-red, final failures in bright red)
  const failRed: Rgb = [239, 68, 68];
  const sampledWarn: Rgb = [249, 115, 22];
  let drewFail = false, drewSampledWarn = false;
  for (const f of diagnostics.sampled.failures) {
    const color = diagnostics.outcome === 'recovered' ? sampledWarn : failRed;
    for (const pt of f.points) {
      pic.shapes.push({
        fill: color,
        alpha: 0.95,
        rings: [diamondRing(toPxX(pt.x), toPxY(pt.y), Math.max(4, pic.scale * 0.3))],
      });
      if (diagnostics.outcome === 'recovered') drewSampledWarn = true; else drewFail = true;
    }
  }
  if (drewSampledWarn) pic.legend.push({ label: 'sampled-miss-stand', colour: '#f97316' });
  if (drewFail) pic.legend.push({ label: 'failed-portal-stand', colour: '#ef4444' });

  // 4. Unreachable loot
  let drewUnreachLoot = false;
  for (const site of diagnostics.loot.sites) {
    if (site.reachable) continue;
    pic.shapes.push({
      fill: failRed,
      alpha: 0.95,
      rings: [diamondRing(toPxX(site.x), toPxY(site.y), Math.max(4, pic.scale * 0.28))],
    });
    drewUnreachLoot = true;
  }
  if (drewUnreachLoot) pic.legend.push({ label: 'unreachable-loot', colour: '#ef4444' });

  return {
    png: picturePng(pic),
    width: pic.width,
    height: pic.height,
    scale: pic.scale,
    legend: pic.legend,
  };
}

// --- Pure-Node PNG decoder / encoder & side-by-side contact sheet compositor ---

interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decode an 8-bit RGB or RGBA non-interlaced PNG into an RGBA byte buffer. */
export function decodePng(bytes: Uint8Array): DecodedPng {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Not a valid PNG');
  }
  let offset = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat: Buffer[] = [];
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + len);
    offset += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const recon = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[rowIn + x]!;
      const left = x >= bpp ? recon[rowOut + x - bpp]! : 0;
      const up = y > 0 ? recon[rowOut - stride + x]! : 0;
      const upLeft = y > 0 && x >= bpp ? recon[rowOut - stride + x - bpp]! : 0;
      let val = v;
      if (filter === 1) val = (v + left) & 255;
      else if (filter === 2) val = (v + up) & 255;
      else if (filter === 3) val = (v + ((left + up) >> 1)) & 255;
      else if (filter === 4) val = (v + paeth(left, up, upLeft)) & 255;
      recon[rowOut + x] = val;
    }
  }

  if (bpp === 4) return { width, height, rgba: recon };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i]!;
    rgba[j + 1] = recon[i + 1]!;
    rgba[j + 2] = recon[i + 2]!;
    rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 4, 'ascii');
  const body = Buffer.concat([head.subarray(4), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([head, data, tail]);
}

/** Encode an RGBA buffer to PNG. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  const out = Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

// Compact 3x5 bitmap font for crisp tile labels in contact sheets.
const FONT_3X5: Record<string, string[]> = {
  A: ['010', '101', '111', '101', '101'], B: ['110', '101', '110', '101', '110'],
  C: ['011', '100', '100', '100', '011'], D: ['110', '101', '101', '101', '110'],
  E: ['111', '100', '110', '100', '111'], F: ['111', '100', '110', '100', '100'],
  G: ['011', '100', '101', '101', '011'], H: ['101', '101', '111', '101', '101'],
  I: ['111', '010', '010', '010', '111'], J: ['001', '001', '001', '101', '010'],
  K: ['101', '101', '110', '101', '101'], L: ['100', '100', '100', '100', '111'],
  M: ['101', '111', '111', '101', '101'], N: ['111', '101', '101', '101', '101'],
  O: ['010', '101', '101', '101', '010'], P: ['110', '101', '110', '100', '100'],
  Q: ['010', '101', '101', '111', '011'], R: ['110', '101', '110', '101', '101'],
  S: ['011', '100', '010', '001', '110'], T: ['111', '010', '010', '010', '010'],
  U: ['101', '101', '101', '101', '111'], V: ['101', '101', '101', '101', '010'],
  W: ['101', '101', '111', '111', '101'], X: ['101', '101', '010', '101', '101'],
  Y: ['101', '101', '010', '010', '010'], Z: ['111', '001', '010', '100', '111'],
  '0': ['111', '101', '101', '101', '111'], '1': ['010', '110', '010', '010', '111'],
  '2': ['110', '001', '010', '100', '111'], '3': ['110', '001', '010', '001', '110'],
  '4': ['101', '101', '111', '001', '001'], '5': ['111', '100', '110', '001', '110'],
  '6': ['011', '100', '111', '101', '111'], '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'], '9': ['111', '101', '111', '001', '110'],
  '-': ['000', '000', '111', '000', '000'], '+': ['000', '010', '111', '010', '000'],
  '.': ['000', '000', '000', '000', '010'], ':': ['000', '010', '000', '010', '000'],
  '/': ['001', '001', '010', '100', '100'], '_': ['000', '000', '000', '000', '111'],
  ' ': ['000', '000', '000', '000', '000'], '|': ['010', '010', '010', '010', '010'],
};

function drawText(rgba: Uint8Array, imgW: number, imgH: number, text: string, x0: number, y0: number, scale = 2, color: Rgb = [241, 245, 249]): void {
  const upper = text.toUpperCase();
  let cx = x0;
  for (const ch of upper) {
    const glyph = FONT_3X5[ch] ?? FONT_3X5[' ']!;
    for (let gy = 0; gy < 5; gy++) {
      const row = glyph[gy]!;
      for (let gx = 0; gx < 3; gx++) {
        if (row[gx] !== '1') continue;
        for (let sy = 0; sy < scale; sy++) {
          const py = y0 + gy * scale + sy;
          if (py < 0 || py >= imgH) continue;
          for (let sx = 0; sx < scale; sx++) {
            const px = cx + gx * scale + sx;
            if (px < 0 || px >= imgW) continue;
            const idx = (py * imgW + px) * 4;
            rgba[idx] = color[0];
            rgba[idx + 1] = color[1];
            rgba[idx + 2] = color[2];
            rgba[idx + 3] = 255;
          }
        }
      }
    }
    cx += 4 * scale;
    if (cx >= imgW - 4) break;
  }
}

export interface ContactSheetTile {
  label: string;
  png: Uint8Array;
}

/** Compose multiple PNGs into a labeled grid contact sheet (pure Node, works for schematic or production PNGs). */
export function composeContactSheet(
  tiles: readonly ContactSheetTile[],
  options: { columns?: number; padding?: number; headerHeight?: number } = {},
): Uint8Array {
  if (!tiles.length) throw new Error('composeContactSheet requires at least one tile');
  const decoded = tiles.map((t) => ({ label: t.label, img: decodePng(t.png) }));
  const cols = Math.max(1, Math.min(options.columns ?? 2, decoded.length));
  const rows = Math.ceil(decoded.length / cols);
  const pad = options.padding ?? 12;
  const headerH = options.headerHeight ?? 24;
  const tileW = Math.max(...decoded.map((d) => d.img.width));
  const tileH = Math.max(...decoded.map((d) => d.img.height));

  const outW = pad + cols * (tileW + pad);
  const outH = pad + rows * (tileH + headerH + pad);
  const rgba = new Uint8Array(outW * outH * 4);
  // Dark slate background (#0f172a)
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 15; rgba[i + 1] = 23; rgba[i + 2] = 42; rgba[i + 3] = 255;
  }

  for (let idx = 0; idx < decoded.length; idx++) {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = pad + col * (tileW + pad);
    const oy = pad + row * (tileH + headerH + pad);
    const { label, img } = decoded[idx]!;

    // Header bar (#1e293b)
    for (let y = oy; y < oy + headerH; y++) {
      for (let x = ox; x < ox + tileW; x++) {
        const p = (y * outW + x) * 4;
        rgba[p] = 30; rgba[p + 1] = 41; rgba[p + 2] = 59; rgba[p + 3] = 255;
      }
    }
    drawText(rgba, outW, outH, label, ox + 6, oy + 7, 2);

    // Blit tile image centered horizontally inside cell
    const bx = ox + Math.floor((tileW - img.width) / 2);
    const by = oy + headerH;
    for (let y = 0; y < img.height; y++) {
      const srcStart = y * img.width * 4;
      const dstStart = ((by + y) * outW + bx) * 4;
      rgba.set(img.rgba.subarray(srcStart, srcStart + img.width * 4), dstStart);
    }
  }

  return encodePng(outW, outH, rgba);
}
