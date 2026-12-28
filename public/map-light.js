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
  // The soft edge, in world units, of an area that names no `falloff`.
  falloff: 48,
  // World units per texel of the baked light, and the most texels a side.
  texel: 32, maxTexels: 1024,
});

/** The map's light areas. A staged list replaces the authored one without mutating the map. */
export function lightingFields(mapAppearance, options = {}) {
  return options.overrides?.lighting?.fields ?? mapAppearance?.lighting?.fields ?? [];
}

// Maps carry no layer name yet: the macro areas are the ones the district recipe emits (`map/micro/lighting.ts`).
const isMacro = field => field.id.startsWith('district-light-');

const channels = c => [c >> 16 & 255, c >> 8 & 255, c & 255];
const pack = (r, g, b) => Math.round(r) << 16 | Math.round(g) << 8 | Math.round(b);

/** Multiply a colour by a light. */
export function lightColor(color, light) {
  if (light === NEUTRAL_LIGHT) return color;
  const [r, g, b] = channels(color), [lr, lg, lb] = channels(light);
  return pack(r * lr / 255, g * lg / 255, b * lb / 255);
}

/** A hue as light: its brightest channel passes whole, so a light tints rather than only darkening. */
function lightOf(tint, intensity) {
  const rgb = channels(tint), top = Math.max(...rgb, 1);
  const hue = pack(...rgb.map(v => v / top * 255));
  return mix(NEUTRAL_LIGHT, hue, Math.max(0, Math.min(MAP_LIGHT.maxStrength, intensity * MAP_LIGHT.gain)));
}

/**
 * The light at a point, as a function `(x, y) => colour`. Three layers, each replacing the one beneath it by its coverage:
 * the `ambient` light, then macro areas, then the areas regions authored. Areas of one layer that overlap share the point
 * by coverage, whatever their order.
 */
export function mapLight(fields, { lighting = true, overrides, ambient = NEUTRAL_LIGHT } = {}) {
  const usable = lighting === false ? [] : (fields ?? []).filter(f => f?.bounds && typeof f.id === 'string');
  if (lighting === false || !usable.length) return () => lighting === false ? NEUTRAL_LIGHT : ambient;
  const areas = usable.map(f => ({
    macro: isMacro(f), rgb: channels(lightOf(resolveSwatch(f.tint, T.cobaltBlue, overrides), Number(f.intensity ?? 0.35))),
    left: f.bounds.x, top: f.bounds.y, right: f.bounds.x + f.bounds.w, bottom: f.bounds.y + f.bounds.h,
    falloff: f.falloff ?? MAP_LIGHT.falloff,
  }));
  const layers = [areas.filter(a => a.macro), areas.filter(a => !a.macro)].filter(layer => layer.length);
  const [ar, ag, ab] = channels(ambient);
  const sampler = layers => (x, y) => {
    let r = ar, g = ag, b = ab;
    for (const layer of layers) {
      let sum = 0, lr = 0, lg = 0, lb = 0;
      for (const a of layer) {
        const dx = Math.max(a.left - x, x - a.right, 0), dy = Math.max(a.top - y, y - a.bottom, 0);
        const distance = dx || dy ? Math.hypot(dx, dy) : 0;
        const cover = distance ? a.falloff > distance ? 1 - distance / a.falloff : 0 : 1;
        if (!cover) continue;
        sum += cover; lr += a.rgb[0] * cover; lg += a.rgb[1] * cover; lb += a.rgb[2] * cover;
      }
      if (!sum) continue;
      const share = Math.max(1, sum), under = 1 - sum / share;
      r = r * under + lr / share; g = g * under + lg / share; b = b * under + lb / share;
    }
    return pack(r, g, b);
  };
  const light = sampler(layers);
  /** The same light along one row, considering only the areas that reach it. */
  light.row = y => sampler(layers.map(layer => layer.filter(a => y > a.top - a.falloff && y < a.bottom + a.falloff || y >= a.top && y <= a.bottom)));
  return light;
}

/** The whole map's light as RGBA texels, sampled at texel centres. `size` is one texel in world units. */
export function bakeMapLight(light, { width, height }) {
  const size = Math.max(MAP_LIGHT.texel, width / MAP_LIGHT.maxTexels, height / MAP_LIGHT.maxTexels);
  const cols = Math.ceil(width / size), rows = Math.ceil(height / size), data = new Uint8ClampedArray(cols * rows * 4);
  let neutral = true;
  for (let row = 0, i = 0; row < rows; row++) {
    const y = (row + 0.5) * size, along = light.row?.(y) ?? light;
    for (let col = 0; col < cols; col++, i += 4) {
      const c = along((col + 0.5) * size, y);
      if (c !== NEUTRAL_LIGHT) neutral = false;
      data[i] = c >> 16 & 255; data[i + 1] = c >> 8 & 255; data[i + 2] = c & 255; data[i + 3] = 255;
    }
  }
  return { size, cols, rows, data, neutral };
}
