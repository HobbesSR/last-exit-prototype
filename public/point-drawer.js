import { part, boundsOf, shapesOf, drawShapes } from './svg-art.js';
import { resolveArtRole } from './appearance.js';
import { resolveParams } from './art-params.js';
import { shadowPad, shadowCanvasGraphics } from './ground-shadow.js';
import { count } from '/shared/profiler.ts';

// The Point drawer (#1695 E1, B1; 29.4.1 "SVG art"): one picture at a point, fitted to a footprint. Statics compile
// to vector ops recorded into the tile cache, so they stay crisp at every zoom; dynamic objects draw a texture the
// browser rasterises from the fitted art, laid out against the real footprint first and never stretched afterwards.
//
// Schema: `#footprint` (read, never drawn) is the box the art fits. `data-fit` on a part says how:
// - `stretch` (the default): its points scale with the footprint.
// - `edges`: anchor each vertex to its nearest pair of edges, scaling uniformly with the shorter fit.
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
 * half of each stroke (A7). When `angle` is non-zero, points rotate about `target`'s centre before computing
 * bounds. Only the designated #rim stroke may take a camera pen before measuring bounds.
 */
export function fitPoint(art, target, { only = null, angle = 0, rimWidth = null } = {}) {
  const F = footprintOf(art), sx = target.w / F.w, sy = target.h / F.h;
  const stretch = p => ({ x: target.x + (p.x - F.x) * sx, y: target.y + (p.y - F.y) * sy });
  const rules = fitRules(art), holderBounds = new Map();
  const cx = target.x + target.w / 2, cy = target.y + target.h / 2;
  const cos = angle ? Math.cos(angle) : 1, sin = angle ? Math.sin(angle) : 0;
  const mapFor = node => {
    const { fit, holder } = rules.get(node);
    let base;
    if (fit === 'stretch') base = stretch;
    else if (fit === 'edges') {
      // Stretch across the centre seam, keeping corner radii and end fittings in proportion.
      const scale = Math.min(sx, sy);
      const dx = (target.w - F.w * scale) / 2, dy = (target.h - F.h * scale) / 2;
      const mx = F.x + F.w / 2, my = F.y + F.h / 2;
      base = p => ({
        x: cx + (p.x - mx) * scale + Math.sign(p.x - mx) * dx,
        y: cy + (p.y - my) * scale + Math.sign(p.y - my) * dy,
      });
    } else {
      if (!fit.startsWith('pin')) throw new Error(`${art.file}#${holder.id ?? holder.tag}: unknown data-fit "${fit}"`);
      const anchor = fit === 'pin' ? '' : fit.slice(4);
      if (!/^(|c|n|s|e|w|ne|nw|se|sw)$/.test(anchor)) throw new Error(`${art.file}#${holder.id ?? holder.tag}: unknown data-fit "${fit}"`);
      if (!holderBounds.has(holder)) holderBounds.set(holder, boundsOf(holder));
      const b = holderBounds.get(holder), c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }, moved = stretch(c);
      const dx = anchor.includes('w') ? target.x - F.x : anchor.includes('e') ? target.x + target.w - (F.x + F.w) : moved.x - c.x;
      const dy = anchor.includes('n') ? target.y - F.y : anchor.includes('s') ? target.y + target.h - (F.y + F.h) : moved.y - c.y;
      base = p => ({ x: p.x + dx, y: p.y + dy });
    }
    if (!angle) return base;
    return p => {
      const q = base(p), dx = q.x - cx, dy = q.y - cy;
      return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
    };
  };
  const source = only ? part(art, only) : art.root;
  const items = shapesOf(source, only ? new Set() : PARAMETERS).map(item => ({ ...item, map: mapFor(item.node) }));
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const item of items) {
    if (rimWidth != null && item.node.id === 'rim' && item.shape.stroke) {
      item.shape = { ...item.shape, stroke: { ...item.shape.stroke, width: rimWidth } };
    }
    const { shape, map } = item;
    const pad = shape.stroke ? shape.stroke.width / 2 : 0;
    for (const s of shape.subpaths) for (const q of s.points) {
      const p = map(q);
      left = Math.min(left, p.x - pad); right = Math.max(right, p.x + pad); top = Math.min(top, p.y - pad); bottom = Math.max(bottom, p.y + pad);
    }
  }
  return { items, bounds: { x: left, y: top, w: right - left, h: bottom - top } };
}

/** Effective target `{ w, h }` of a point asset after optional parameter overrides. */
export function pointSize(entry, params = null) {
  const art = footprintOf(entry.art);
  return params ? { w: params['footprint.width'] ?? art.w, h: params['footprint.height'] ?? art.h } : art;
}

/** The shapes a point's shadow is cast from: `#silhouette` if the art has one, else what it draws. */
function shadowItems(art, target, angle = 0) {
  return part(art, 'silhouette') ? fitPoint(art, target, { only: 'silhouette', angle }).items : fitPoint(art, target, { angle }).items;
}

/** The items a dynamic point's silhouette texture draws, in the picture's own layout (so it shares its bounds). */
const shadowLayout = (entry, w, h, layout) => part(entry.art, 'silhouette')
  ? fitPoint(entry.art, { x: -w / 2, y: -h / 2, w, h }, { only: 'silhouette' }).items : layout.items;

const unionBox = (a, b) => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/**
 * Record a static point into the tile cache: `entry` is a compiled catalog asset, `binding` its binding, `at`
 * the anchor in world units and `box` the footprint to fit (the art's own size about `at` when omitted).
 * `context` is what its roles resolve against (`ink`, `material`, `variant`). A ground pad goes on the ground
 * layer; an overhead group (`options.group`) records into that group; a ground object also records its centred
 * shadow (A4). `options.angle` rotates the fitted art about `target`'s centre. An optional `clip` filters fitted art before recording.
 * `options.cameraPen` records the #rim with the tile cache's shared camera pen.
 * Returns the record bound (A7), or null when clipped away.
 */
export function recordPoint(cache, entry, binding, at, context, box = null, params = null, { group = null, angle = 0, clip = null, sign = false, cameraPen = false } = {}) {
  // A footprint-fitted point is drawn at its binding's footprint size (the hybrid), else the SVG's.
  const F = pointSize(entry, params);
  const target = box ?? { x: at.x - F.w / 2, y: at.y - F.h / 2, w: F.w, h: F.h };
  const layout = fitPoint(entry.art, target, { angle });
  const { bounds } = layout;
  const items = clip ? clip(layout) : layout.items;
  if (clip && !items.length) return null;
  const color = role => resolveArtRole(role, context);
  const pad = 1;
  if (cameraPen) {
    const rim = items.find(item => item.node.id === 'rim')?.shape.stroke;
    cache.recordWall(bounds, Infinity, (g, width) => drawShapes(g, items,
      { color, strokeWidth: stroke => stroke === rim ? width : stroke.width }), group);
  } else {
    const g = group !== null
      ? cache.record(bounds.x - pad, bounds.y - pad, bounds.x + bounds.w + pad, bounds.y + bounds.h + pad, group)
      : sign ? cache.recordSign(bounds.x - pad, bounds.y - pad, bounds.x + bounds.w + pad, bounds.y + bounds.h + pad)
      : binding.plane === 'ground'
        ? cache.recordGround(bounds.x - pad, bounds.y - pad, bounds.x + bounds.w + pad, bounds.y + bounds.h + pad)
        : cache.record(bounds.x - pad, bounds.y - pad, bounds.x + bounds.w + pad, bounds.y + bounds.h + pad);
    drawShapes(g, items, { color });
  }
  if (group !== null || binding.plane !== 'ground-object' || !binding.shadow) return bounds;
  const tier = binding.shadow.tier;
  const spad = shadowPad(cache.shadowTiers?.[tier]);
  const shadowBounds = { x: bounds.x - spad, y: bounds.y - spad, w: bounds.w + spad * 2, h: bounds.h + spad * 2 };
  drawShapes(cache.recordShadow(shadowBounds.x - pad, shadowBounds.y - pad, shadowBounds.x + shadowBounds.w + pad, shadowBounds.y + shadowBounds.h + pad, tier),
    shadowItems(entry.art, target, angle), { color, silhouette: context.ink?.groundShadow ?? 0 });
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
 * the asset, the resolved roles, the optional rim pen, the LOD tier and the footprint size quantised to 1/4 unit. Sizes are
 * the cache policy (#1698: the long door at two widths; footprints come from content, so a match holds a handful).
 */
function rolesKey(entry, context) {
  let out = '';
  const roles = entry.roles;
  for (let i = 0; i < roles.length; i++) {
    const hex = resolveArtRole(roles[i], context).toString(16);
    out = i ? `${out}.${hex}` : hex;
  }
  return out;
}

export function pointKey(entry, w, h, context, lod = 'high', back = null) {
  const qw = Math.round(w * 4) / 4, qh = Math.round(h * 4) / 4;
  if (lod === 'low') {
    const outer = resolveArtRole(entry.lod.outer, context).toString(16);
    if (entry.lod.hollow) return { key: `lod:${entry.id}:hollow:${outer}:${qw}x${qh}`, w: qw, h: qh, lod: 'low' };
    const inner = resolveArtRole(entry.lod.inner, context).toString(16);
    return { key: `lod:${entry.id}:${outer}.${inner}:${qw}x${qh}`, w: qw, h: qh, lod: 'low' };
  }
  const colours = rolesKey(entry, context);
  const id = back ? `${back.id}+${entry.id}` : entry.id;
  const fullColours = back ? `${rolesKey(back, context)}+${colours}` : colours;
  const pen = context.rimWidth == null ? '' : `:rim-${context.rimWidth}`;
  const suffix = lod === 'med' ? ':med' : '';
  return { key: `point:${id}:${fullColours}:${qw}x${qh}${pen}${suffix}`, w: qw, h: qh, lod };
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
export function pointTexture(entry, w, h, context, lod = 'high', back = null) {
  const k = pointKey(entry, w, h, context, lod, back);
  if (k.lod === 'low') return { ...k, layout: null, backLayout: null };
  const target = { x: -k.w / 2, y: -k.h / 2, w: k.w, h: k.h };
  const only = lod === 'med' || Math.min(k.w, k.h) < 16 ? entry.lod?.compact : null;
  const layout = fitPoint(entry.art, target, { only, rimWidth: context.rimWidth });
  const backLayout = back ? fitPoint(back.art, target, { rimWidth: context.rimWidth }) : null;
  if (!backLayout) return { ...k, layout, backLayout: null };
  const a = backLayout.bounds, b = layout.bounds;
  const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w), y1 = Math.max(a.y + a.h, b.y + b.h);
  return { ...k, layout: { ...layout, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } }, backLayout };
}

/**
 * Pooled images for dynamic points, such as loot cases, gates, traps and sensors. Each draw places one image of the
 * fitted texture (or generated E6 LOD marker at `low`) at the body's pose and, beneath it at `high`, its shadow: its
 * silhouette tinted flat, scaled about the anchor (A2). Images are reused by draw order; textures are made once per
 * key and kept until `reset`.
 */
const LOW_ATLAS_KEY = 'point:low-atlas';
const LOW_ATLAS_SIZE = 512;
const LOW_ATLAS_PAD = 1;
const lowAtlases = new WeakMap();

const hexColor = c => `#${c.toString(16).padStart(6, '0')}`;

function paintLowMarker(ctx, cw, ch, entry, context) {
  const outerHex = hexColor(resolveArtRole(entry.lod.outer, context));
  if (entry.lod.shape === 'jambs') {
    // The long edges of a hollow panel read as a closed leaf at a few pixels.
    const width = Math.min(cw / 4, ch / 2);
    ctx.fillStyle = outerHex;
    ctx.fillRect(0, 0, width, ch);
    ctx.fillRect(cw - width, 0, width, ch);
    return;
  }
  if (entry.lod.shape === 'ellipse') {
    const lineWidth = entry.lod.hollow ? Math.max(2, Math.min(cw, ch) * 0.18) : 0;
    ctx.beginPath();
    ctx.ellipse(cw / 2, ch / 2, (cw - lineWidth) / 2, (ch - lineWidth) / 2, 0, 0, Math.PI * 2);
    if (lineWidth) {
      ctx.strokeStyle = outerHex;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    } else {
      ctx.fillStyle = outerHex;
      ctx.fill();
    }
    return;
  }
  if (entry.lod.hollow) {
    const lw = Math.max(2, Math.min(cw, ch) * 0.18);
    ctx.strokeStyle = outerHex;
    ctx.lineWidth = lw;
    ctx.strokeRect(lw / 2, lw / 2, cw - lw, ch - lw);
    return;
  }
  ctx.fillStyle = outerHex;
  ctx.fillRect(0, 0, cw, ch);
  const inset = Math.max(1, Math.min(cw, ch) * 0.2);
  if (cw > 2 * inset && ch > 2 * inset) {
    ctx.fillStyle = hexColor(resolveArtRole(entry.lod.inner, context));
    ctx.fillRect(inset, inset, cw - 2 * inset, ch - 2 * inset);
  }
}

function getLowAtlas(textures, owner) {
  if (!textures.createCanvas) return null;
  let atlas = lowAtlases.get(textures);
  if (!atlas || !textures.exists(LOW_ATLAS_KEY)) {
    const tex = textures.createCanvas(LOW_ATLAS_KEY, LOW_ATLAS_SIZE, LOW_ATLAS_SIZE);
    atlas = { tex, ctx: tex.getContext(), shelfX: 0, shelfY: 0, shelfH: 0, dirty: false, frames: new Set(), owners: new Set() };
    lowAtlases.set(textures, atlas);
  }
  atlas.owners.add(owner);
  return atlas;
}

function packLowAtlas(atlas, key, cw, ch, entry, context) {
  if (atlas.frames.has(key)) return true;
  const sw = cw + LOW_ATLAS_PAD * 2, sh = ch + LOW_ATLAS_PAD * 2;
  if (atlas.shelfX + sw > LOW_ATLAS_SIZE) {
    atlas.shelfY += atlas.shelfH; atlas.shelfX = 0; atlas.shelfH = 0;
  }
  if (sw > LOW_ATLAS_SIZE || atlas.shelfY + sh > LOW_ATLAS_SIZE) return false;
  const ax = atlas.shelfX + LOW_ATLAS_PAD, ay = atlas.shelfY + LOW_ATLAS_PAD;
  atlas.shelfX += sw;
  atlas.shelfH = Math.max(atlas.shelfH, sh);
  atlas.ctx.save();
  atlas.ctx.translate(ax, ay);
  atlas.ctx.clearRect(0, 0, cw, ch);
  paintLowMarker(atlas.ctx, cw, ch, entry, context);
  atlas.ctx.restore();
  atlas.tex.add(key, 0, ax, ay, cw, ch);
  atlas.frames.add(key);
  atlas.dirty = true;
  return true;
}

export class PointImages {
  constructor(scene, shadowLayer, layer, catalog) {
    this.scene = scene; this.shadowLayer = shadowLayer; this.layer = layer; this.catalog = catalog;
    this.images = []; this.shadows = []; this.states = []; this.used = 0; this.anyShadows = false;
    this.blitter = null; this.bobs = []; this.bobStates = []; this.bobUsed = 0; this.blitterVisible = null;
    this.keys = new Set(); this.layerVisible = null; this.shadowVisible = null;
    // Placement per texture key, so a hit skips the fit: an object that only moves or turns costs a key lookup.
    this.placements = new Map();
  }
  begin() { this.used = 0; this.bobUsed = 0; this.anyShadows = false; }
  texture(entry, w, h, context, lod = 'high', back = null, shadowTier = null, shadowSpec = null) {
    const { key: baseKey } = pointKey(entry, w, h, context, lod, back);
    const cacheKey = shadowTier && lod === 'high' ? `${baseKey}:sh-${shadowTier}` : baseKey;
    const known = this.placements.get(cacheKey);
    if (known) return known;
    const t = pointTexture(entry, w, h, context, lod, back);
    if (t.lod === 'low') {
      const cw = Math.max(2, Math.ceil(t.w)), ch = Math.max(2, Math.ceil(t.h));
      const atlas = getLowAtlas(this.scene.textures, this);
      if (atlas && packLowAtlas(atlas, t.key, cw, ch, entry, context)) {
        const placement = { key: LOW_ATLAS_KEY, frame: t.key, cw, ch, originX: 0.5, originY: 0.5, scale: 1, shadowKey: null };
        this.placements.set(cacheKey, placement);
        return placement;
      }
      if (!this.scene.textures.exists(t.key)) {
        const canvas = document.createElement('canvas');
        canvas.width = cw; canvas.height = ch;
        paintLowMarker(canvas.getContext('2d'), cw, ch, entry, context);
        this.scene.textures.addCanvas(t.key, canvas);
        this.keys.add(t.key);
      }
      const placement = { key: t.key, frame: undefined, originX: 0.5, originY: 0.5, scale: 1, shadowKey: null };
      this.placements.set(cacheKey, placement);
      return placement;
    }
    const texels = t.lod === 'med' ? POINT_MED_TEXELS : POINT_TEXELS;
    const b = t.layout.bounds;
    const color = role => resolveArtRole(role, context);
    if (!this.scene.textures.exists(t.key)) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(b.w * texels) + 2); canvas.height = Math.max(1, Math.ceil(b.h * texels) + 2);
      const ctx = canvas.getContext('2d');
      ctx.setTransform(texels, 0, 0, texels, (1 - b.x * texels), (1 - b.y * texels));
      const g = canvasGraphics(ctx);
      if (t.backLayout) drawShapes(g, t.backLayout.items, { color });
      drawShapes(g, t.layout.items, { color });
      this.scene.textures.addCanvas(t.key, canvas);
      this.keys.add(t.key);
    }
    let shadowKey = null, shadowOriginX = 0.5, shadowOriginY = 0.5;
    if (t.lod === 'high' && shadowTier && shadowSpec) {
      // Uniformly dilated + softened white halo texture, tinted by multiplication at draw time (#1721).
      shadowKey = `${t.key}:shadow:${shadowTier}`;
      const spad = Math.ceil(shadowPad(shadowSpec) * texels) + 2;
      const sw = Math.max(1, Math.ceil(b.w * texels) + spad * 2);
      const sh = Math.max(1, Math.ceil(b.h * texels) + spad * 2);
      if (!this.scene.textures.exists(shadowKey)) {
        const mask = document.createElement('canvas');
        mask.width = sw; mask.height = sh;
        const mctx = mask.getContext('2d');
        mctx.setTransform(texels, 0, 0, texels, spad - b.x * texels, spad - b.y * texels);
        const sg = shadowCanvasGraphics(mctx, shadowSpec.width, '#ffffff');
        const items = t.backLayout ? shadowLayout(back, t.w, t.h, t.backLayout) : shadowLayout(entry, t.w, t.h, t.layout);
        drawShapes(sg, items, { color, silhouette: 0xffffff });
        const blurPx = shadowSpec.softness * texels;
        let out = mask;
        if (blurPx > 0.25) {
          out = document.createElement('canvas');
          out.width = sw; out.height = sh;
          const octx = out.getContext('2d');
          octx.filter = `blur(${blurPx.toFixed(2)}px)`;
          octx.drawImage(mask, 0, 0);
        }
        this.scene.textures.addCanvas(shadowKey, out);
        this.keys.add(shadowKey);
      }
      shadowOriginX = (spad - b.x * texels) / sw;
      shadowOriginY = (spad - b.y * texels) / sh;
    }
    const tw = Math.ceil(b.w * texels) + 2, th = Math.ceil(b.h * texels) + 2;
    // The anchor (the footprint's centre, 0,0 in the layout) as a fraction of the texture.
    const placement = {
      key: t.key, frame: undefined, originX: (1 - b.x * texels) / tw, originY: (1 - b.y * texels) / th,
      scale: 1 / texels, shadowKey, shadowOriginX, shadowOriginY,
    };
    this.placements.set(cacheKey, placement);
    return placement;
  }
  /** Draw one point: `binding`, box size `w`×`h` (footprint when omitted), pose, role context and `shadow` (`{ color, tiers }`). */
  draw(binding, w, h, x, y, angle, context, shadow, { lod = 'high', tint = 0xffffff, alpha = 1, scale = 1, under = null } = {}) {
    count('calls.pointDraw');
    const entry = this.catalog.get(binding.asset);
    const back = under ? this.catalog.get(under.asset) : null;
    if (w == null || h == null) { const size = pointBindingSize(entry, binding); w ??= size.w; h ??= size.h; }
    const shadowTier = (binding.shadow ?? under?.shadow)?.tier ?? null;
    const shadowSpec = shadowTier && shadow?.tiers ? shadow.tiers[shadowTier] : null;
    const t = this.texture(entry, w, h, context, lod, back, shadowTier, shadowSpec);
    if (t.key === LOW_ATLAS_KEY && angle === 0 && scale === 1 && this.scene.add.blitter) {
      if (!this.blitter) {
        this.blitter = this.scene.add.blitter(0, 0, LOW_ATLAS_KEY);
        this.layer.add(this.blitter);
      }
      const bi = this.bobUsed++, bx = x - t.cw / 2, by = y - t.ch / 2;
      let bob = this.bobs[bi], bs = this.bobStates[bi];
      if (!bob) {
        bob = this.bobs[bi] = this.blitter.create(bx, by, t.frame, true);
        if (tint !== 0xffffff) bob.setTint(tint);
        if (alpha !== 1) bob.setAlpha(alpha);
        this.bobStates[bi] = { frame: t.frame, x: bx, y: by, tint, alpha, vis: true };
      } else {
        if (bs.frame !== t.frame) { bob.setFrame(t.frame); bs.frame = t.frame; }
        if (bs.x !== bx || bs.y !== by) { bob.setPosition(bx, by); bs.x = bx; bs.y = by; }
        if (bs.tint !== tint) { bob.setTint(tint); bs.tint = tint; }
        if (bs.alpha !== alpha) { bob.setAlpha(alpha); bs.alpha = alpha; }
        if (!bs.vis) { bob.setVisible(true); bs.vis = true; }
      }
      return;
    }
    const i = this.used++;
    // Every shadow lies beneath every object, so one shadow never darkens its neighbour.
    const make = (layer, frame) => { const image = this.scene.add.image(0, 0, t.key, frame); layer.add(image); return image; };
    let image = this.images[i], cast = this.shadows[i], s = this.states[i];
    if (!image) {
      cast = this.shadows[i] = make(this.shadowLayer);
      image = this.images[i] = make(this.layer, t.frame);
      s = this.states[i] = {
        key: t.key, frame: t.frame, ox: null, oy: null, scale: null, x: null, y: null, angle: null, tint: null, alpha: null, vis: null,
        skey: null, sox: null, soy: null, sscale: null, sx: null, sy: null, sangle: null, scolor: null, salpha: null, svis: null,
      };
    }
    // Scale the cached picture and its cast together without rasterising each pose.
    const size = t.scale * scale;
    if (t.shadowKey && shadowSpec) {
      this.anyShadows = true;
      const skey = t.shadowKey, shadowAlpha = shadowSpec.alpha * alpha;
      if (s.skey !== skey) { cast.setTexture(skey); s.skey = skey; }
      if (s.sox !== t.shadowOriginX || s.soy !== t.shadowOriginY) { cast.setOrigin(t.shadowOriginX, t.shadowOriginY); s.sox = t.shadowOriginX; s.soy = t.shadowOriginY; }
      if (s.sscale !== size) { cast.setScale(size); s.sscale = size; }
      if (s.sx !== x || s.sy !== y) { cast.setPosition(x, y); s.sx = x; s.sy = y; }
      if (s.sangle !== angle) { cast.setRotation(angle); s.sangle = angle; }
      if (s.scolor !== shadow.color) { cast.setTint(shadow.color); s.scolor = shadow.color; }
      if (s.salpha !== shadowAlpha) { cast.setAlpha(shadowAlpha); s.salpha = shadowAlpha; }
      if (!s.svis) { cast.setVisible(true); s.svis = true; }
    } else if (s.svis !== false) {
      cast.setVisible(false); s.svis = false;
    }
    if (s.key !== t.key || s.frame !== t.frame) { image.setTexture(t.key, t.frame); s.key = t.key; s.frame = t.frame; }
    if (s.ox !== t.originX || s.oy !== t.originY) { image.setOrigin(t.originX, t.originY); s.ox = t.originX; s.oy = t.originY; }
    if (s.scale !== size) { image.setScale(size); s.scale = size; }
    if (s.x !== x || s.y !== y) { image.setPosition(x, y); s.x = x; s.y = y; }
    if (s.angle !== angle) { image.setRotation(angle); s.angle = angle; }
    if (s.tint !== tint) { image.setTint(tint); s.tint = tint; }
    if (s.alpha !== alpha) { image.setAlpha(alpha); s.alpha = alpha; }
    if (!s.vis) { image.setVisible(true); s.vis = true; }
  }
  end() {
    const atlas = lowAtlases.get(this.scene.textures);
    if (atlas?.dirty) { atlas.tex.refresh(); atlas.dirty = false; }
    for (let i = this.used; i < this.images.length && (this.states[i].vis || this.states[i].svis); i++) {
      const s = this.states[i];
      if (s.vis) { this.images[i].setVisible(false); s.vis = false; }
      if (s.svis) { this.shadows[i].setVisible(false); s.svis = false; }
    }
    for (let i = this.bobUsed; i < this.bobs.length && this.bobStates[i].vis; i++) {
      this.bobs[i].setVisible(false); this.bobStates[i].vis = false;
    }
    const wantLayer = this.used > 0 || this.bobUsed > 0, wantShadow = this.anyShadows;
    if (this.blitter) {
      const wantBlitter = this.bobUsed > 0;
      if (this.blitterVisible !== wantBlitter) { this.blitter.setVisible(wantBlitter); this.blitterVisible = wantBlitter; }
    }
    if (this.layerVisible !== wantLayer) { this.layer.setVisible(wantLayer); this.layerVisible = wantLayer; }
    if (this.shadowVisible !== wantShadow) { this.shadowLayer.setVisible(wantShadow); this.shadowVisible = wantShadow; }
  }
  /** Forget every image and texture: a new map, or a restyle that changes resolved roles. */
  reset() {
    for (const image of [...this.images, ...this.shadows]) image.destroy();
    this.images.length = 0; this.shadows.length = 0; this.states.length = 0;
    if (this.blitter) { this.blitter.destroy(); this.blitter = null; }
    this.bobs.length = 0; this.bobStates.length = 0;
    this.used = 0; this.bobUsed = 0; this.anyShadows = false;
    this.layerVisible = null; this.shadowVisible = null; this.blitterVisible = null;
    for (const key of this.keys) if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
    this.keys.clear(); this.placements.clear();
    const atlas = lowAtlases.get(this.scene.textures);
    if (atlas) {
      atlas.owners.delete(this);
      if (atlas.owners.size === 0) {
        if (this.scene.textures.exists(LOW_ATLAS_KEY)) this.scene.textures.remove(LOW_ATLAS_KEY);
        lowAtlases.delete(this.scene.textures);
      }
    }
  }
}
