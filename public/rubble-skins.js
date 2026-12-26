import { RUBBLE_MIXES } from './art-catalog.js';
import { resolveArtRole } from './appearance.js';
import { drawShapes } from './svg-art.js';
import { followPath, pick, placeBand, placeFill, placeHeap, shrink, stream } from './overdraw-drawer.js';

/*
 * Skins for low piles of rubble (#1829; 11.2.2, 29.4.1 "Rubble skins"). A pile's shape is the map's and never changes. This picks which skin a
 * pile wears and lays the parts of `rubble-skins.svg` on it: a bed over the whole shape, a ragged edge round it, a raised crest, then loose pieces.
 */

const SKINS = new Set(Object.values(RUBBLE_MIXES).flatMap(mix => mix.skins));

/** A mix's skin at a place: that of the nearest of a scatter of points, about `patch` apart. */
function skinAt({ patch, skins }, x, y) {
  const i = Math.floor(x / patch), j = Math.floor(y / patch);
  let best = null;
  for (let v = j - 1; v <= j + 1; v++) for (let u = i - 1; u <= i + 1; u++) {
    const next = stream(u, v, 'rubble-patch'), away = Math.hypot((u + next()) * patch - x, (v + next()) * patch - y);
    if (!best || away < best.away) best = { away, next };
  }
  return pick(best.next, skins);
}

/**
 * The skin each low pile wears, by obstacle; one that names no skin this client knows is left out and drawn plain. Piles that lie together take
 * the skin at the largest of them, so no heap changes from one to another halfway.
 */
export function rubbleSkins(obstacles) {
  const worn = new Map(), asking = new Map();
  for (const o of obstacles) {
    const asked = o.appearance?.rubble;
    if (Object.hasOwn(RUBBLE_MIXES, asked ?? '')) (asking.get(asked) ?? asking.set(asked, []).get(asked)).push(o);
    else if (SKINS.has(asked)) worn.set(o, asked);
  }
  for (const [asked, piles] of asking) {
    const mix = RUBBLE_MIXES[asked], left = new Set(piles.sort((a, b) => b.w * b.h - a.w * a.h || a.x - b.x || a.y - b.y)), { join } = mix;
    for (const first of left) {
      const skin = skinAt(mix, first.x + first.w / 2, first.y + first.h / 2), heap = [first];
      left.delete(first);
      for (const p of heap) {
        worn.set(p, skin);
        for (const q of left) if (q.x < p.x + p.w + join && p.x < q.x + q.w + join && q.y < p.y + p.h + join && p.y < q.y + q.h + join) { left.delete(q); heap.push(q); }
      }
    }
  }
  return worn;
}

/** The colour of a whole pile from afar, and what a wall's scree beside it is drawn towards. */
export const rubbleTone = ({ skin }, name, ink) => resolveArtRole(skin.get(`${name}-far`, 'fill')[0].items[0].shape.fill.role, { ink });

/** Everything drawn on one pile, from the bottom up. */
export function dressPile({ skin, params }, name, points, next) {
  const get = (part, contract) => skin.get(`${name}-${part}`, contract), heap = size => ({ per: params[`${size}.per`], min: params[`${size}.min`], max: params[`${size}.max`], lean: params[`${size}.lean`], apart: params[`${size}.apart`] });
  const edge = (part, outline) => {
    const strips = get(part, 'strip'), from = Math.floor(next() * strips.length);
    return placeBand([...strips.slice(from), ...strips.slice(0, from)], followPath(outline, true), { flip: next() < 0.5 });
  };
  const crest = shrink(points, params['crest.share']);
  return [
    ...placeFill(get('bed', 'fill')[0], points), ...edge('edge', points),
    ...placeFill(get('crest-bed', 'fill')[0], crest), ...edge('crest', crest),
    ...placeHeap(get('small', 'piece'), points, heap('small'), next), ...placeHeap(get('big', 'piece'), points, heap('big'), next),
  ];
}

/** The most a skin is drawn past the pile's solid shape, with the widest pen. */
const REACH = 14;

/** Record a pile in its skin. Zoomed out it is the plain shape in the skin's tone, with the same pen as today's. */
export function recordRubble(cache, o, points, name, ink, overdraw, thickness, plain) {
  const sheet = overdraw(`rubble.${name}`), color = role => resolveArtRole(role, { ink });
  let items;
  const xs = points.map(p => p.x), ys = points.map(p => p.y), x = Math.min(...xs) - REACH, y = Math.min(...ys) - REACH;
  cache.recordWall({ x, y, w: Math.max(...xs) + REACH - x, h: Math.max(...ys) + REACH - y }, thickness, (g, width, merged, detailed) => {
    if (merged || !detailed) return plain(g, width, merged, detailed);
    items ??= dressPile(sheet, name, points, stream(o.x + o.w / 2, o.y + o.h / 2, 'rubble'));
    drawShapes(g, items, { color, strokeWidth: stroke => stroke.role === 'rubble.contour' && stroke.width >= 2 ? width : stroke.width });
  });
}
