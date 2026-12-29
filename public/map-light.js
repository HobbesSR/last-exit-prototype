// The light on the map (29.4.2 "Map light"). One colour per point, multiplied into everything there: baked into the
// static tiles, and tinted onto moving objects from the same resolver, so an object always matches its ground.
// Presentation only: reads the map's appearance and never the simulation's state.
import { T, mix } from './palette.js';
import { resolveSwatch } from './appearance.js';

/** Light that leaves every colour as it was drawn. */
export const NEUTRAL_LIGHT = 0xffffff;

export const MAP_LIGHT = Object.freeze({
  // How much of an area's colour its light takes on, per unit of authored `intensity`.
  gain: 1.3,
  // No light removes more than this share of its colour, so shapes keep their own hue under it.
  maxStrength: 0.8,
  // The most an area's `brightness` multiplies by: twice, which the tiles' blend can hold.
  maxBrightness: 2,
  // The soft edge, in world units, of an area that names no `falloff`.
  falloff: 48,
  // World units a side of the squares areas are indexed by, so a point asks only the areas near it.
  bucket: 256,
  // World units per texel of the baked light, and the most texels a side.
  texel: 32, maxTexels: 1024,
});

/** The map's light areas. A staged list replaces the authored one without mutating the map. */
export function lightingFields(mapAppearance, options = {}) {
  return options.overrides?.lighting?.fields ?? mapAppearance?.lighting?.fields ?? [];
}

/**
 * The light under every area: the map's ambient light as a colour, or its gradient as a function `(x, y) => colour`.
 * Neutral when it states neither. Staged lighting replaces only what it names.
 */
export function baseLight(mapAppearance, { overrides } = {}) {
  const colour = ({ tint, intensity = 0.35 }) => lightOf(resolveSwatch(tint, T.cobaltBlue, overrides), Number(intensity));
  const { ambient, gradient } = { ...mapAppearance?.lighting, ...overrides?.lighting };
  if (ambient) return colour(ambient);
  if (!gradient) return NEUTRAL_LIGHT;
  const { from, to } = gradient, start = colour(from), end = colour(to), dx = to.x - from.x, dy = to.y - from.y, length = dx * dx + dy * dy || 1;
  return (x, y) => mix(start, end, Math.max(0, Math.min(1, ((x - from.x) * dx + (y - from.y) * dy) / length)));
}

// The generators name each layer by its ids' prefix: what the tile library asks for in `map/macro-light.ts`, and region
// types in `map/micro/lighting.ts`.
const LAYERS = ['macro-light:', 'region-type-light:'], DRAWN = LAYERS.length;
const LAYER_NAMES = ['library', 'region type', 'drawn'];
const layerOf = id => { const i = LAYERS.findIndex(prefix => id.startsWith(prefix)); return i < 0 ? DRAWN : i; };
/** Boxes of a region type's light whose ids differ only after a `#` are one area, such as the cells of an uneven region. */
const areaOf = id => id.split('#')[0];

const channels = c => [c >> 16 & 255, c >> 8 & 255, c & 255];
const pack = (r, g, b) => Math.round(r) << 16 | Math.round(g) << 8 | Math.round(b);

/** Multiply a colour by a light. */
export function lightColor(color, light) {
  if (light === NEUTRAL_LIGHT) return color;
  const [r, g, b] = channels(color), [lr, lg, lb] = channels(light);
  return pack(r * lr / 255, g * lg / 255, b * lb / 255);
}

/** The pure hue in a light, and how strong the light is from 0 to 1: white light has none. */
export function lightHue(light) {
  const rgb = channels(light), strength = 1 - Math.min(...rgb) / 255;
  return { color: strength ? pack(...rgb.map(v => 255 - (255 - v) / strength)) : NEUTRAL_LIGHT, strength };
}

/** A hue as light: its brightest channel passes whole, so a light tints rather than only darkening. */
function lightOf(tint, intensity) {
  const rgb = channels(tint), top = Math.max(...rgb, 1);
  const hue = pack(...rgb.map(v => v / top * 255));
  return mix(NEUTRAL_LIGHT, hue, Math.max(0, Math.min(MAP_LIGHT.maxStrength, intensity * MAP_LIGHT.gain)));
}

/** How far a point is from the segment `a`-`b`. */
function fromSegment(x, y, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a.x + t * dx - x, a.y + t * dy - y);
}
function fromOutline(x, y, points) {
  let nearest = Infinity;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) nearest = Math.min(nearest, fromSegment(x, y, points[j], points[i]));
  return nearest;
}
/**
 * A lamp's oval, ready to sample: the brightest point `hot`, and a ring of points round it.
 * No cone is cast and nothing blocks it. A builder keeps it off whatever would throw a big shadow.
 */
function ovalOf({ x, y, rx, ry, angle, hot, core = 0 }) {
  const cos = Math.cos(angle), sin = Math.sin(angle), h = Math.max(-0.95, Math.min(0.95, hot)), c = Math.max(0, Math.min(0.99, core));
  const ring = Array.from({ length: 32 }, (_, i) => { const u = rx * Math.cos(i * Math.PI / 16), v = ry * Math.sin(i * Math.PI / 16); return { x: x + u * cos - v * sin, y: y + u * sin + v * cos }; });
  return { x, y, cos, sin, rx, ry, hot: h, core: c, ring };
}
/** Light on an oval: full out to `core` of the way from the brightest point to the rim, then easing to nothing. */
function ovalCover(o, x, y) {
  const dx = x - o.x, dy = y - o.y, u = (dx * o.cos + dy * o.sin) / o.rx - o.hot, v = (dy * o.cos - dx * o.sin) / o.ry;
  const a = u * u + v * v;
  if (!a) return 1;
  // How far along the ray from the brightest point, through here, to the rim.
  const b = o.hot * u, way = a / (Math.sqrt(b * b + a * (1 - o.hot * o.hot)) - b);
  if (way >= 1) return 0;
  const t = Math.max(0, (way - o.core) / (1 - o.core));
  return (1 - t * t) ** 2;
}
/** How much of an area's light reaches a point: all of it inside, fading to none over its `falloff` outside. */
function coverOf(a, x, y) {
  const dx = Math.max(a.left - x, x - a.right, 0), dy = Math.max(a.top - y, y - a.bottom, 0);
  if (dx > a.falloff || dy > a.falloff) return 0;
  if (a.oval) return ovalCover(a.oval, x, y);
  let distance = dx || dy ? Math.hypot(dx, dy) : 0;
  if (a.points) {
    let inside = false;
    if (!distance) for (let i = 0, j = a.points.length - 1; i < a.points.length; j = i++) {
      const p = a.points[i], q = a.points[j];
      if (p.y > y !== q.y > y && x < (q.x - p.x) * (y - p.y) / (q.y - p.y) + p.x) inside = !inside;
    }
    if (inside) return 1;
    if (!a.falloff) return 0;
    distance = fromOutline(x, y, a.points);
  }
  return distance ? a.falloff > distance ? 1 - distance / a.falloff : 0 : 1;
}

/**
 * The light at a point, as a function `(x, y) => colour`. Each layer replaces the one beneath it by its coverage: the
 * `base` light (`baseLight`), the areas macro's library asks for, region types' defaults, then the areas builders drew.
 * Overlapping areas of the first layers share a point by coverage. Drawn areas paint in order, each over the ones before it, so a builder lights a
 * room and then a lamp in it. `roof` gives the light on top of buildings, which leaves out `indoor` areas.
 *
 * A moving object's tint can't brighten it, so the colour given is no brighter than white and keeps its hue. `texel`
 * gives a tile's colour: the same, or half the full light when `bright` says an area goes past white.
 */
export function mapLight(fields, { lighting = true, overrides, base = NEUTRAL_LIGHT, roof = false } = {}) {
  if (lighting === false) return () => NEUTRAL_LIGHT;
  const usable = (fields ?? []).filter(f => f?.bounds && typeof f.id === 'string' && !(roof && f.indoor));
  const { bucket } = MAP_LIGHT, buckets = new Map();
  // Sorted, so a region type's boxes are met together and the order undrawn areas arrive in can't matter.
  const areas = usable.map((f, order) => ({
    layer: layerOf(f.id), area: areaOf(f.id), order,
    rgb: channels(lightOf(resolveSwatch(f.tint, T.cobaltBlue, overrides), Number(f.intensity ?? 0.35))).map(v => v * Math.max(0, Math.min(MAP_LIGHT.maxBrightness, f.brightness ?? 1))),
    left: f.bounds.x, top: f.bounds.y, right: f.bounds.x + f.bounds.w, bottom: f.bounds.y + f.bounds.h,
    points: f.points?.length > 2 ? f.points : null, oval: f.oval ? ovalOf(f.oval) : null, falloff: f.oval ? 0 : f.falloff ?? MAP_LIGHT.falloff,
  })).sort((a, b) => a.layer - b.layer || (a.layer === DRAWN ? a.order - b.order : a.area < b.area ? -1 : a.area > b.area ? 1 : 0));
  for (const a of areas) {
    const x1 = Math.floor((a.right + a.falloff) / bucket), y1 = Math.floor((a.bottom + a.falloff) / bucket);
    for (let by = Math.floor((a.top - a.falloff) / bucket); by <= y1; by++) for (let bx = Math.floor((a.left - a.falloff) / bucket); bx <= x1; bx++) {
      const key = `${bx},${by}`;
      if (buckets.has(key)) buckets.get(key).push(a); else buckets.set(key, [a]);
    }
  }
  const under = typeof base === 'function' ? base : () => base;
  const bright = usable.some(f => f.brightness > 1);
  let lastX, lastY, near;
  const resolve = (x, y, texel) => {
    const bx = Math.floor(x / bucket), by = Math.floor(y / bucket);
    if (bx !== lastX || by !== lastY) { near = buckets.get(`${bx},${by}`); lastX = bx; lastY = by; }
    const beneath = under(x, y);
    if (!near && !texel) return beneath;
    let [r, g, b] = channels(beneath), i = 0;
    while (near && i < near.length && near[i].layer !== DRAWN) {
      const { layer } = near[i];
      let sum = 0, lr = 0, lg = 0, lb = 0;
      while (i < near.length && near[i].layer === layer) {
        const { area, rgb } = near[i];
        // An area covers a point as well as its best box does.
        let cover = 0;
        for (; i < near.length && near[i].layer === layer && near[i].area === area; i++) if (cover < 1) cover = Math.max(cover, coverOf(near[i], x, y));
        sum += cover; lr += rgb[0] * cover; lg += rgb[1] * cover; lb += rgb[2] * cover;
      }
      if (!sum) continue;
      const share = Math.max(1, sum), left = 1 - sum / share;
      r = r * left + lr / share; g = g * left + lg / share; b = b * left + lb / share;
    }
    for (; near && i < near.length; i++) {
      const cover = coverOf(near[i], x, y), { rgb } = near[i];
      if (cover) { r += (rgb[0] - r) * cover; g += (rgb[1] - g) * cover; b += (rgb[2] - b) * cover; }
    }
    if (texel) return pack(Math.min(255, r / 2), Math.min(255, g / 2), Math.min(255, b / 2));
    const over = Math.max(255, r, g, b) / 255;
    return pack(r / over, g / over, b / over);
  };
  const light = (x, y) => resolve(x, y, false);
  light.areas = areas; light.bright = bright; light.base = under === base ? 'gradient' : 'ambient';
  light.texel = bright ? (x, y) => resolve(x, y, true) : light;
  return light;
}

/**
 * What lights a point, as `mapLight` mixes it: each area's `share` of the colour there, largest first. The shares add up
 * to 1, with what the areas leave going to the `gradient` or `ambient` light under them.
 */
export function lightShares(light, x, y) {
  let shares = [{ layer: light.base ?? 'ambient', id: null, share: 1 }];
  const over = (layer, added, sum) => {
    const scale = Math.max(1, sum), under = 1 - sum / scale;
    shares = [...shares.map(s => ({ ...s, share: s.share * under })), ...added.map(a => ({ layer, id: a.id, share: a.cover / scale }))];
  };
  const areas = light.areas ?? [];
  for (let i = 0; i < areas.length;) {
    const { layer } = areas[i], covers = new Map();
    // Drawn areas paint one at a time. The rest of a layer's areas share the point.
    do { const { area } = areas[i]; covers.set(area, Math.max(covers.get(area) ?? 0, coverOf(areas[i], x, y))); i++; }
    while (layer !== DRAWN && i < areas.length && areas[i].layer === layer);
    const added = [...covers].map(([id, cover]) => ({ id, cover })).filter(a => a.cover > 0);
    if (added.length) over(LAYER_NAMES[layer], added, added.reduce((n, a) => n + a.cover, 0));
  }
  return shares.filter(s => s.share > 0.005).sort((a, b) => b.share - a.share);
}

/**
 * The whole map's light as RGBA texels, sampled at texel centres. `size` is one texel in world units. `fine` holds the
 * texels, as `row * cols + col`, that an edge too sharp for them passes near. A tile samples `light` itself there.
 */
export function bakeMapLight(light, { width, height }) {
  const size = Math.max(MAP_LIGHT.texel, width / MAP_LIGHT.maxTexels, height / MAP_LIGHT.maxTexels);
  const cols = Math.ceil(width / size), rows = Math.ceil(height / size), data = new Uint8ClampedArray(cols * rows * 4), fine = new Set();
  const { texel = light, bright = false } = light;
  let neutral = true;
  for (let row = 0, i = 0; row < rows; row++) {
    const y = (row + 0.5) * size;
    for (let col = 0; col < cols; col++, i += 4) {
      const c = texel((col + 0.5) * size, y);
      if (c !== NEUTRAL_LIGHT) neutral = false;
      data[i] = c >> 16 & 255; data[i + 1] = c >> 8 & 255; data[i + 2] = c & 255; data[i + 3] = 255;
    }
  }
  for (const a of light.areas ?? []) {
    if (!a.oval && a.falloff >= 2 * size) continue;
    // Blending between texels reaches one past the edge's own, and a texel's corner is 0.71 of one from its centre.
    const reach = a.falloff + 1.75 * size, corners = a.oval?.ring ?? a.points ?? [{ x: a.left, y: a.top }, { x: a.right, y: a.top }, { x: a.right, y: a.bottom }, { x: a.left, y: a.bottom }];
    for (let row = Math.max(0, Math.floor((a.top - reach) / size)); row < rows && row * size < a.bottom + reach; row++)
      for (let col = Math.max(0, Math.floor((a.left - reach) / size)); col < cols && col * size < a.right + reach; col++)
        // Texels this far apart show as bands in a lamp's gradient, so all of it is sampled.
        if (a.oval || fromOutline((col + 0.5) * size, (row + 0.5) * size, corners) < reach) fine.add(row * cols + col);
  }
  return { size, cols, rows, data, neutral, bright, fine, texel };
}
