import { part, boundsOf, shapesOf, drawShapes, nodesOf } from './svg-art.js';
import { resolveArtRole } from './appearance.js';
import { resolveParams } from './art-params.js';
import { SHADOW_PASSES } from './tile-cache.js';

// The Point drawer (#1695 E1, B1; 29.4.1 "SVG art"): one picture at a point, fitted to a footprint. Statics compile
// to vector ops recorded into the tile cache, so they stay crisp at every zoom; dynamic objects draw a texture the
// browser rasterises from the fitted art, laid out against the real footprint first and never stretched afterwards.
//
// Schema: `#footprint` (read, never drawn) is the box the art fits. `data-fit` on a part says how:
// - `stretch` (the default): its points scale with the footprint.
// - `pin`: it keeps its size, and its centre moves as a stretched point would.
// - `pin-<n|s|e|w|ne|nw|se|sw>`: it keeps its size and its distance from those footprint edges.
// `#silhouette`, when present, is the shadow's shape (read, never drawn); otherwise the drawn parts cast.

const PARAMETERS = new Set(['footprint', 'silhouette']);

/** The art's footprint box, in its own units. */
export function footprintOf(art) {
  const node = part(art, 'footprint');
  const box = node && boundsOf(node);
  if (!box || !(box.w > 0 && box.h > 0)) throw new Error(`${art.file}: a point asset needs a #footprint rect`);
  return box;
}

/** The fit rule a node inherits, with the node that set it. */
function fitRules(art) {
  const rules = new Map();
  const walk = (node, rule) => {
    const own = node.data.fit ? { fit: node.data.fit, holder: node } : rule;
    rules.set(node, own);
    for (const child of node.children) walk(child, own);
  };
  walk(art.root, { fit: 'stretch', holder: art.root });
  return rules;
}

/**
 * Lay out the art against a target box `{ x, y, w, h }` (in the target's units, for example a body's own frame).
 * Returns `{ items, bounds }`: drawable shapes each with its own point map, and the fitted bounds including
 * half of each stroke (A7). Strokes keep their authored width (B1: never stretch a stroke).
 */
export function fitPoint(art, target, { only = null } = {}) {
  const F = footprintOf(art), sx = target.w / F.w, sy = target.h / F.h;
  const stretch = p => ({ x: target.x + (p.x - F.x) * sx, y: target.y + (p.y - F.y) * sy });
  const rules = fitRules(art), holderBounds = new Map();
  const mapFor = node => {
    const { fit, holder } = rules.get(node);
    if (fit === 'stretch') return stretch;
    if (!fit.startsWith('pin')) throw new Error(`${art.file}#${holder.id ?? holder.tag}: unknown data-fit "${fit}"`);
    const anchor = fit === 'pin' ? '' : fit.slice(4);
    if (!/^(|c|n|s|e|w|ne|nw|se|sw)$/.test(anchor)) throw new Error(`${art.file}#${holder.id ?? holder.tag}: unknown data-fit "${fit}"`);
    if (!holderBounds.has(holder)) holderBounds.set(holder, boundsOf(holder));
    const b = holderBounds.get(holder), c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }, moved = stretch(c);
    const dx = anchor.includes('w') ? target.x - F.x : anchor.includes('e') ? target.x + target.w - (F.x + F.w) : moved.x - c.x;
    const dy = anchor.includes('n') ? target.y - F.y : anchor.includes('s') ? target.y + target.h - (F.y + F.h) : moved.y - c.y;
    return p => ({ x: p.x + dx, y: p.y + dy });
  };
  const source = only ? part(art, only) : art.root;
  const items = shapesOf(source, only ? new Set() : PARAMETERS).map(item => ({ ...item, map: mapFor(item.node) }));
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { shape, map } of items) {
    const pad = shape.stroke ? shape.stroke.width / 2 : 0;
    for (const s of shape.subpaths) for (const q of s.points) {
      const p = map(q);
      left = Math.min(left, p.x - pad); right = Math.max(right, p.x + pad); top = Math.min(top, p.y - pad); bottom = Math.max(bottom, p.y + pad);
    }
  }
  return { items, bounds: { x: left, y: top, w: right - left, h: bottom - top } };
}

/** The shapes a point's shadow is cast from: `#silhouette` if the art has one, else what it draws. */
function shadowItems(art, target) {
  return part(art, 'silhouette') ? fitPoint(art, target, { only: 'silhouette' }).items : fitPoint(art, target).items;
}

/** The items a dynamic point's silhouette texture draws, in the picture's own layout (so it shares its bounds). */
const shadowLayout = (entry, t) => part(entry.art, 'silhouette')
  ? fitPoint(entry.art, { x: -t.w / 2, y: -t.h / 2, w: t.w, h: t.h }, { only: 'silhouette' }).items : t.layout.items;

/** Scale a fitted layout's point maps about `c` by `s`: the centred shadow, p' = c + s·(p − c) (#1695 A2). */
const scaleItems = (items, c, s) => items.map(item => ({ ...item, map: p => { const q = item.map(p); return { x: c.x + s * (q.x - c.x), y: c.y + s * (q.y - c.y) }; } }));

const unionBox = (a, b) => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/**
 * Record a static point into the tile cache: `entry` is a compiled catalog asset, `binding` its binding, `at`
 * the anchor in world units and `box` the footprint to fit (the art's own size about `at` when omitted).
 * `context` is what its roles resolve against (`ink`, `material`, `variant`). A ground pad goes on the ground
 * layer; a ground object also records its centred shadow (A4). Returns the record bound: art, shadow and strokes (A7).
 */
export function recordPoint(cache, entry, binding, at, context, box = null, params = null) {
  // A footprint-fitted point is drawn at its binding's footprint size (the hybrid), else the SVG's.
  const art = footprintOf(entry.art);
  const F = params ? { w: params['footprint.width'] ?? art.w, h: params['footprint.height'] ?? art.h } : art;
  const target = box ?? { x: at.x - F.w / 2, y: at.y - F.h / 2, w: F.w, h: F.h };
  const { items, bounds } = fitPoint(entry.art, target);
  const color = role => resolveArtRole(role, context);
  const pad = 1;
  const g = binding.plane === 'ground'
    ? cache.recordGround(bounds.x - pad, bounds.y - pad, bounds.x + bounds.w + pad, bounds.y + bounds.h + pad)
    : cache.record(bounds.x - pad, bounds.y - pad, bounds.x + bounds.w + pad, bounds.y + bounds.h + pad);
  drawShapes(g, items, { color });
  if (binding.plane !== 'ground-object' || !binding.shadow) return bounds;
  const c = { x: target.x + target.w / 2, y: target.y + target.h / 2 }, s = binding.shadow.scale;
  const shadow = scaleItems(shadowItems(entry.art, target), c, s);
  const shadowBounds = { x: c.x + s * (bounds.x - c.x), y: c.y + s * (bounds.y - c.y), w: bounds.w * s, h: bounds.h * s };
  drawShapes(cache.recordShadow(shadowBounds.x - pad, shadowBounds.y - pad, shadowBounds.x + shadowBounds.w + pad, shadowBounds.y + shadowBounds.h + pad, SHADOW_PASSES.object),
    shadow, { color, silhouette: context.ink?.groundShadow ?? 0, strokeScale: s });
  return unionBox(bounds, shadowBounds);
}

/** A Graphics-shaped adapter over a 2D canvas context, so `drawShapes` paints a texture the browser rasterises. */
export function canvasGraphics(ctx) {
  const rgba = (c, a) => `rgba(${c >> 16 & 255},${c >> 8 & 255},${c & 255},${a})`;
  const path = (points, close) => { ctx.beginPath(); points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); if (close) ctx.closePath(); };
  return {
    fillStyle(c, a = 1) { ctx.fillStyle = rgba(c, a); },
    lineStyle(width, c, a = 1) { ctx.lineWidth = width; ctx.strokeStyle = rgba(c, a); ctx.lineJoin = 'round'; },
    fillPoints(points) { path(points, true); ctx.fill(); },
    strokePoints(points, close) { path(points, close); ctx.stroke(); },
  };
}

/** Texels per world unit in a dynamic point's texture: crisp up to about 3× zoom; medium LOD uses 1 texel. */
export const POINT_TEXELS = 3;
export const POINT_MED_TEXELS = 1;

/**
 * The texture key and layout for a fitted dynamic point (B1). The key names every input that changes its pixels:
 * the asset, the resolved roles, the LOD tier and the exact footprint size, quantised to 1/4 unit. Exact sizes are
 * the cache policy (#1698: the long door at two widths; footprints come from content, so a match holds a handful).
 */
export function pointKey(entry, w, h, context, lod = 'high') {
  const qw = Math.round(w * 4) / 4, qh = Math.round(h * 4) / 4;
  if (lod === 'low') {
    const outer = resolveArtRole(entry.lod.outer, context).toString(16);
    if (entry.lod.hollow) return { key: `lod:${entry.id}:hollow:${outer}:${qw}x${qh}`, w: qw, h: qh, lod: 'low' };
    const inner = resolveArtRole(entry.lod.inner, context).toString(16);
    return { key: `lod:${entry.id}:${outer}.${inner}:${qw}x${qh}`, w: qw, h: qh, lod: 'low' };
  }
  const colours = entry.roles.map(role => resolveArtRole(role, context).toString(16)).join('.');
  const suffix = lod === 'med' ? ':med' : '';
  return { key: `point:${entry.id}:${colours}:${qw}x${qh}${suffix}`, w: qw, h: qh, lod };
}

const bindingSizes = new WeakMap();
/** Resolved footprint size `{ w, h }` for a `fit: 'footprint'` binding, cached per binding (the hybrid, #1698). */
export function pointBindingSize(entry, binding) {
  let size = bindingSizes.get(binding);
  if (!size) {
    const p = resolveParams(entry, binding);
    size = { w: p['footprint.width'], h: p['footprint.height'] };
    bindingSizes.set(binding, size);
  }
  return size;
}

/** The texture key with the fitted layout it is drawn from. */
export function pointTexture(entry, w, h, context, lod = 'high') {
  const k = pointKey(entry, w, h, context, lod);
  return { ...k, layout: k.lod === 'low' ? null : fitPoint(entry.art, { x: -k.w / 2, y: -k.h / 2, w: k.w, h: k.h }) };
}

/**
 * Pooled images for dynamic points, such as loot cases, gates, traps and sensors. Each draw places one image of the
 * fitted texture (or generated E6 LOD marker at `low`) at the body's pose and, beneath it at `high`, its shadow: its
 * silhouette tinted flat, scaled about the anchor (A2). Images are reused by draw order; textures are made once per
 * key and kept until `reset`.
 */
export class PointImages {
  constructor(scene, shadowLayer, layer, catalog) {
    this.scene = scene; this.shadowLayer = shadowLayer; this.layer = layer; this.catalog = catalog;
    this.images = []; this.shadows = []; this.used = 0; this.keys = new Set();
    // Placement per texture key, so a hit skips the fit: an object that only moves or turns costs a key lookup.
    this.placements = new Map();
  }
  begin() { this.used = 0; }
  texture(entry, w, h, context, lod = 'high') {
    const { key } = pointKey(entry, w, h, context, lod);
    const known = this.placements.get(key);
    if (known && this.scene.textures.exists(key)) return known;
    const t = pointTexture(entry, w, h, context, lod);
    if (t.lod === 'low') {
      const cw = Math.max(2, Math.ceil(t.w)), ch = Math.max(2, Math.ceil(t.h));
      if (!this.scene.textures.exists(t.key)) {
        const canvas = document.createElement('canvas');
        canvas.width = cw; canvas.height = ch;
        const ctx = canvas.getContext('2d');
        const hex = c => `#${c.toString(16).padStart(6, '0')}`;
        const outerHex = hex(resolveArtRole(entry.lod.outer, context));
        if (entry.lod.hollow) {
          const lw = Math.max(2, Math.min(cw, ch) * 0.18);
          ctx.strokeStyle = outerHex;
          ctx.lineWidth = lw;
          ctx.strokeRect(lw / 2, lw / 2, cw - lw, ch - lw);
        } else {
          ctx.fillStyle = outerHex;
          ctx.fillRect(0, 0, cw, ch);
          const inset = Math.max(1, Math.min(cw, ch) * 0.2);
          if (cw > 2 * inset && ch > 2 * inset) {
            ctx.fillStyle = hex(resolveArtRole(entry.lod.inner, context));
            ctx.fillRect(inset, inset, cw - 2 * inset, ch - 2 * inset);
          }
        }
        this.scene.textures.addCanvas(t.key, canvas);
        this.keys.add(t.key);
      }
      const placement = { key: t.key, originX: 0.5, originY: 0.5, scale: 1, hasShadow: false };
      this.placements.set(key, placement);
      return placement;
    }
    const texels = t.lod === 'med' ? POINT_MED_TEXELS : POINT_TEXELS;
    const withShadow = t.lod === 'high';
    if (!this.scene.textures.exists(t.key)) {
      // The picture, and its silhouette in white for the shadow. A white silhouette tinted by multiplication keeps the
      // shadow colour exact at anti-aliased edges; `setTintFill` on the picture mixes the picture's own edge colour
      // back in there, which showed as a light fringe round every case shadow (#1698 captures).
      const b = t.layout.bounds;
      const passes = withShadow ? [[t.key, null], [`${t.key}:silhouette`, 0xffffff]] : [[t.key, null]];
      for (const [k, silhouette] of passes) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.ceil(b.w * texels) + 2); canvas.height = Math.max(1, Math.ceil(b.h * texels) + 2);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(texels, 0, 0, texels, (1 - b.x * texels), (1 - b.y * texels));
        drawShapes(canvasGraphics(ctx), silhouette === null ? t.layout.items : shadowLayout(entry, t), { color: role => resolveArtRole(role, context), silhouette });
        this.scene.textures.addCanvas(k, canvas);
        this.keys.add(k);
      }
    }
    const b = t.layout.bounds, tw = Math.ceil(b.w * texels) + 2, th = Math.ceil(b.h * texels) + 2;
    // The anchor (the footprint's centre, 0,0 in the layout) as a fraction of the texture.
    const placement = { key: t.key, originX: (1 - b.x * texels) / tw, originY: (1 - b.y * texels) / th, scale: 1 / texels, hasShadow: withShadow };
    this.placements.set(key, placement);
    return placement;
  }
  /** Draw one point: `binding`, box size `w`×`h` (footprint when omitted), pose, role context and `shadow` (`{ color, alpha }`). */
  draw(binding, w, h, x, y, angle, context, shadow, { lod = 'high', tint = 0xffffff, alpha = 1 } = {}) {
    const entry = this.catalog.get(binding.asset);
    if (w == null || h == null) { const size = pointBindingSize(entry, binding); w ??= size.w; h ??= size.h; }
    const t = this.texture(entry, w, h, context, lod);
    const i = this.used++;
    // Every shadow lies beneath every object, so one shadow never darkens its neighbour.
    const make = layer => { const image = this.scene.add.image(0, 0, t.key); layer.add(image); return image; };
    let image = this.images[i], cast = this.shadows[i];
    if (!image) { cast = this.shadows[i] = make(this.shadowLayer); image = this.images[i] = make(this.layer); }
    const scale = t.hasShadow && shadow && binding.shadow ? binding.shadow.scale : 0;
    if (cast.texture.key !== (scale > 0 ? `${t.key}:silhouette` : t.key)) cast.setTexture(scale > 0 ? `${t.key}:silhouette` : t.key);
    cast.setOrigin(t.originX, t.originY).setScale(scale * t.scale).setPosition(x, y).setRotation(angle).setVisible(scale > 0);
    if (scale > 0) cast.setTint(shadow.color).setAlpha(shadow.alpha);
    if (image.texture.key !== t.key) image.setTexture(t.key);
    image.setOrigin(t.originX, t.originY).setScale(t.scale).setPosition(x, y).setRotation(angle).setTint(tint).setAlpha(alpha).setVisible(true);
  }
  end() {
    for (let i = this.used; i < this.images.length && (this.images[i].visible || this.shadows[i].visible); i++) { this.images[i].setVisible(false); this.shadows[i].setVisible(false); }
    this.layer.setVisible(this.used > 0); this.shadowLayer.setVisible(this.used > 0);
  }
  /** Forget every image and texture: a new map, or a restyle that changes resolved roles. */
  reset() {
    for (const image of [...this.images, ...this.shadows]) image.destroy();
    this.images.length = 0; this.shadows.length = 0; this.used = 0;
    for (const key of this.keys) if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
    this.keys.clear(); this.placements.clear();
  }
}

/** Every node of a compiled asset, for tools. */
export const assetNodes = entry => [...nodesOf(entry.art.root)];
