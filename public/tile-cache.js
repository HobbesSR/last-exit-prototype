import { silhouetteWidth } from './silhouette-pen.js';
import { count } from '/shared/profiler.ts';
import { DEFAULT_THEME, groundShadowTiers, css } from './palette.js';
import { SHADOW_TIERS, shadowPad, shadowCanvasGraphics } from './ground-shadow.js';

// Static drawings are recorded once and rasterised into cached tile textures, so a frame blits a few
// quads instead of re-tessellating every shape. Phaser's Graphics replays and re-triangulates its
// whole command list on every render; it is not a cache. Recorded drawings are indexed by CELL squares.
const CELL = 512;
// A tile spans CELL << level world units. The level rises as the camera pulls back, so a tile stays at
// least this many screen pixels across and a whole-arena view needs a handful of tiles, not hundreds.
const MIN_TILE_PIXELS = 256;
// Tiles kept rasterised beyond the view, so walking into a tile rarely has to build it on that frame.
const PREFETCH_TILES = 1, RETAIN_TILES = 3;
// Tile building allowed per frame. At least one tile is built, the most urgent first.
const BUILD_MS = 8;
// Texels per world unit are multiples of 1/16, so a tile is always a whole number of texels.
const MIN_RESOLUTION = 1 / 16, MAX_RESOLUTION = 2;
// Each tile's texture overlaps its neighbours by one texel, or filtering blends its edge with nothing
// and the tile grid shows as faint seams. Drawings this close to a tile are drawn into it.
const SEAM = 1 / MIN_RESOLUTION;
// Each Graphics method a recorder accepts, recorded for replay into the tiles it touches.
const STATIC_DRAWS = ['fillStyle', 'lineStyle', 'fillPoints', 'strokePoints', 'fillRect', 'strokeRect', 'fillRoundedRect', 'strokeRoundedRect', 'lineBetween', 'fillCircle', 'fillEllipse', 'fillTriangle', 'beginPath', 'arc', 'strokePath'];
// The base plane is drawn in three layers: ground, then the ground-sitting shadows, then the objects standing
// on it (29.4 "Drawing planes"). Within a layer drawings replay in the order they were recorded.
const GROUND = 0, OBJECT = 1;
// Floor eraser marker for building shadows: erases every building's interior floor from the `roof` tier (#1695 B3, #1721).
export const SHADOW_FLOOR = 'floor';
const SHADOW_TEXTURE = 'tile-cache-shadow';

/**
 * A cache of baked static drawings. The base plane's tiles go beneath everything in `world`; each
 * overhead group (a roof, a tree's canopy) has tiles of its own in its layer's container, so the group
 * owns its alpha and visibility. It knows nothing of maps: it is handed boxes and draw calls.
 */
export class TileCache {
  /** `layers` maps an overhead group's layer name to the container its tiles join. */
  constructor(scene, world, layers) {
    this.scene = scene; this.world = world; this.layers = layers;
    this.scratch = scene.make.graphics({ x: 0, y: 0, add: false });
    this.groups = new Map();
    // Shadows merge per height tier (uniform dilation + blur) and take max alpha across tiers (#1695 B2, #1721).
    this.shadowColor = 0x05080b;
    this.shadowTiers = groundShadowTiers(DEFAULT_THEME);
    this.reset();
  }
  /** Destroy every texture and forget every drawing and group. */
  reset() {
    for (const cache of [this.tiles, this.overheadTiles]) for (const tile of cache?.values() || []) tile.texture?.destroy();
    this.drawings = []; this.drawingsByCell = new Map(); this.tiles = new Map(); this.layerOf = [];
    this.shadows = []; this.shadowsByCell = new Map(); this.shadowTier = [];
    this.overheadDrawings = []; this.overheadByCell = new Map(); this.overheadTiles = new Map(); this.groups.clear();
  }
  /**
   * A recorder for one static drawing inside the given world box. Its calls are replayed into every
   * tile the box touches, and each tile's texture clips them to its own square, so a shape that
   * straddles a seam is drawn whole on both sides of it. `group` names an overhead group, or null
   * for the base plane.
   */
  record(left, top, right, bottom, group = null) {
    const drawings = group === null ? this.drawings : this.overheadDrawings;
    const byCell = group === null ? this.drawingsByCell : this.overheadByCell;
    if (group === null) this.layerOf[drawings.length] = OBJECT;
    return this.index(drawings, byCell, left, top, right, bottom, group);
  }
  /** Keep zoom-sensitive walls in object order and in the same spatial index.
   * SEAM covers a one-pixel pen at the coarsest tile resolution. */
  recordWall(bounds, thickness, draw, group = null) {
    const drawings = group === null ? this.drawings : this.overheadDrawings;
    const byCell = group === null ? this.drawingsByCell : this.overheadByCell;
    if (group === null) this.layerOf[drawings.length] = OBJECT;
    this.index(drawings, byCell, bounds.x, bounds.y, bounds.x + bounds.w, bounds.y + bounds.h,
      group, { thickness, draw });
  }
  /** A recorder for a drawing on the ground layer: beneath every shadow and object (29.4 "Drawing planes"). */
  recordGround(left, top, right, bottom) {
    this.layerOf[this.drawings.length] = GROUND;
    return this.index(this.drawings, this.drawingsByCell, left, top, right, bottom, null);
  }
  /**
   * A recorder for a ground-sitting shadow in a named height tier (`roof`, `wall`, `prop`), or `SHADOW_FLOOR`
   * to erase a building's interior floor from the `roof` tier. Record un-dilated silhouettes; the tile cache
   * merges each tier, widens and softens once, and keeps the darker value across tiers (#1721).
   */
  recordShadow(left, top, right, bottom, tier) {
    this.shadowTier[this.shadows.length] = tier;
    return this.index(this.shadows, this.shadowsByCell, left, top, right, bottom, null);
  }
  /** Index a new drawing by the cells its box touches and return its recorder. */
  index(drawings, byCell, left, top, right, bottom, group, wall = null) {
    const id = drawings.length;
    drawings.push(wall ? { wall } : []);
    for (let cy = Math.floor((top - SEAM) / CELL); cy <= Math.floor((bottom + SEAM) / CELL); cy++) for (let cx = Math.floor((left - SEAM) / CELL); cx <= Math.floor((right + SEAM) / CELL); cx++) {
      const key = `${cx},${cy}`;
      if (!byCell.has(key)) byCell.set(key, group === null ? [] : new Map());
      if (group === null) byCell.get(key).push(id);
      else {
        if (!byCell.get(key).has(group)) byCell.get(key).set(group, []);
        byCell.get(key).get(group).push(id);
      }
    }
    if (wall) return;
    const calls = drawings[id];
    const recorder = {};
    for (const method of STATIC_DRAWS) recorder[method] = (...args) => { calls.push(method, args); return recorder; };
    return recorder;
  }
  /**
   * Declare an overhead group drawn in `layer` within `bounds`. The returned state's `visible` and
   * `alpha` are read on every `update`.
   */
  group(id, layer, bounds, prior = null) {
    // A restyled roof keeps the fade it was part way through rather than flashing back to opaque.
    const group = { layer, bounds, visible: prior?.visible ?? true, alpha: prior?.alpha ?? 1, textures: new Set() };
    this.groups.set(id, group);
    return group;
  }
  setGroup(id, visible, alpha = this.groups.get(id)?.alpha ?? 1) {
    const group = this.groups.get(id);
    if (!group) return;
    group.visible = visible; group.alpha = alpha;
    for (const texture of group.textures) texture.setVisible(visible && texture.overheadShown).setAlpha(alpha);
  }
  /** Rasterise the drawings that touch a tile, in the order they were recorded. */
  rasterise(tile, resolution, walls) {
    const cells = 1 << tile.level, span = CELL * cells, tileLeft = tile.tx * span, tileTop = tile.ty * span;
    const overhead = tile.group !== null;
    const drawings = overhead ? this.overheadDrawings : this.drawings;
    const byCell = overhead ? this.overheadByCell : this.drawingsByCell;
    const ids = new Set();
    for (let cy = tile.ty * cells; cy < (tile.ty + 1) * cells; cy++) for (let cx = tile.tx * cells; cx < (tile.tx + 1) * cells; cx++)
      for (const id of (overhead ? byCell.get(`${cx},${cy}`)?.get(tile.group) : byCell.get(`${cx},${cy}`)) || []) ids.add(id);
    tile.resolution = resolution;
    const shadowIds = new Set();
    if (!overhead) for (let cy = tile.ty * cells; cy < (tile.ty + 1) * cells; cy++) for (let cx = tile.tx * cells; cx < (tile.tx + 1) * cells; cx++)
      for (const id of this.shadowsByCell.get(`${cx},${cy}`) || []) shadowIds.add(id);
    if (!ids.size && !shadowIds.size) { tile.empty = true; return; }
    // The tile plus one texel of its neighbours on every side; see SEAM.
    // An overhead group gets only the texels in its footprint, not a full tile's worth of transparent space.
    const box = overhead ? this.groups.get(tile.group).bounds : null;
    const pixelLeft = Math.floor(Math.max(tileLeft, box?.x ?? tileLeft) * resolution);
    const pixelTop = Math.floor(Math.max(tileTop, box?.y ?? tileTop) * resolution);
    const pixelRight = Math.ceil(Math.min(tileLeft + span, box ? box.x + box.w : tileLeft + span) * resolution);
    const pixelBottom = Math.ceil(Math.min(tileTop + span, box ? box.y + box.h : tileTop + span) * resolution);
    if (pixelRight <= pixelLeft || pixelBottom <= pixelTop) { tile.empty = true; return; }
    const rawWidth = pixelRight - pixelLeft + 2, rawHeight = pixelBottom - pixelTop + 2, texel = 1 / resolution;
    // Phaser 3.90 RenderTexture defaults to forceEven=true, which rounds the frame to even without
    // resizing its RenderTarget (autoResize=false) and stretches odd-sized cropped overhead textures.
    const width = rawWidth + (rawWidth & 1), height = rawHeight + (rawHeight & 1);
    // A new texture rather than resize(), which left content clipped and offset in Phaser 3.90.
    if (tile.texture?.width !== width || tile.texture?.height !== height) {
      if (overhead && tile.texture) this.groups.get(tile.group).textures.delete(tile.texture);
      tile.texture?.destroy();
      tile.texture = this.scene.add.renderTexture((pixelLeft - 1) * texel, (pixelTop - 1) * texel, width, height).setOrigin(0, 0);
      if (overhead) {
        const group = this.groups.get(tile.group);
        this.layers[group.layer].add(tile.texture);
        group.textures.add(tile.texture);
      }
      else this.world.addAt(tile.texture, 0);
    }
    if (overhead) {
      // The rounded allocation can survive a resolution change even when the clipped
      // bounds move. Keep the gutter for filtering, but blend each visible pixel once.
      tile.texture.setPosition((pixelLeft - 1) * texel, (pixelTop - 1) * texel);
      // An exposed roof rim extends past its group bounds. Only trim shared tile edges.
      const x = box.x < tileLeft ? 1 : 0;
      const y = box.y < tileTop ? 1 : 0;
      const right = box.x + box.w > tileLeft + span ? rawWidth - 1 : width;
      const bottom = box.y + box.h > tileTop + span ? rawHeight - 1 : height;
      tile.texture.setCrop(x, y, right - x, bottom - y);
    }
    const g = this.scratch.clear().setScale(resolution), ox = 1 - pixelLeft, oy = 1 - pixelTop;
    tile.walls = null;
    const replay = (list, chosen) => {
      for (const id of chosen) {
        const calls = list[id];
        if (calls.wall) {
          const { thickness, draw } = calls.wall;
          const range = tile.walls ??= {
            width: walls.width, detailed: walls.detailed, mergedMax: 0, faceMin: Infinity,
          };
          const merged = thickness < walls.cutoff;
          if (merged) range.mergedMax = Math.max(range.mergedMax, thickness);
          else range.faceMin = Math.min(range.faceMin, thickness);
          draw(g, walls.width, merged, walls.detailed);
        } else {
          for (let i = 0; i < calls.length; i += 2) g[calls[i]](...calls[i + 1]);
        }
      }
    };
    const sorted = [...ids].sort((a, b) => a - b);
    tile.texture.clear().setScale(texel);
    if (overhead) replay(drawings, sorted);
    else {
      replay(drawings, sorted.filter(id => this.layerOf[id] === GROUND));
      if (shadowIds.size) {
        tile.texture.draw(g, ox, oy); g.clear();
        const shadowSorted = [...shadowIds].sort((a, b) => a - b);
        if (this.rasteriseShadows(width, height, resolution, ox, oy, shadowSorted)) {
          tile.texture.draw(SHADOW_TEXTURE, 0, 0);
        }
      }
      replay(drawings, sorted.filter(id => this.layerOf[id] !== GROUND));
    }
    tile.texture.draw(g, ox, oy);
    g.clear();
    count('work.tileRasterise');
  }
  /** Reusable offscreen 2D canvas for static tile shadow rasterisation. */
  ensureShadowCanvas(prop, w, h, readFreq = false) {
    let entry = this[prop];
    if (!entry) {
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      entry = this[prop] = { canvas, ctx: canvas.getContext('2d', readFreq ? { willReadFrequently: true } : undefined) };
    } else if (entry.canvas.width !== w || entry.canvas.height !== h) {
      entry.canvas.width = w; entry.canvas.height = h;
    }
    return entry;
  }
  /** The scratch CanvasTexture a tile's merged tiered halos are uploaded through, sized to the tile. */
  shadowCanvasTexture(width, height) {
    const textures = this.scene.textures;
    let shade = textures.exists(SHADOW_TEXTURE) ? textures.get(SHADOW_TEXTURE) : null;
    if (!shade || shade.width !== width || shade.height !== height) {
      if (shade) textures.remove(SHADOW_TEXTURE);
      shade = textures.createCanvas(SHADOW_TEXTURE, width, height);
    }
    return shade;
  }
  /**
   * Rasterise a tile's tiered ground shadows onto `SHADOW_TEXTURE`: merge silhouettes within each tier,
   * dilate uniformly by the tier's `width` and soften by `softness` on a seam-padded canvas, erase building
   * floors from `roof`, and take max opacity across tiers so halos never stack (#1695 B2, #1721).
   */
  rasteriseShadows(width, height, resolution, ox, oy, shadowSorted) {
    if (!this.shadowTiers) return false;
    const byTier = { roof: [], wall: [], prop: [] }, floors = [];
    for (const id of shadowSorted) {
      const tier = this.shadowTier[id];
      if (tier === SHADOW_FLOOR) floors.push(id);
      else if (byTier[tier]) byTier[tier].push(id);
    }
    const activeTiers = SHADOW_TIERS.filter(t => byTier[t].length > 0 && this.shadowTiers[t]);
    if (!activeTiers.length) return false;
    const maxPadWorld = Math.max(...activeTiers.map(t => shadowPad(this.shadowTiers[t])));
    const padPx = Math.ceil(maxPadWorld * resolution);
    const sw = width + padPx * 2, sh = height + padPx * 2;
    const replayInto = (ctx, ids, dilate, color, tx, ty) => {
      ctx.save();
      ctx.setTransform(resolution, 0, 0, resolution, tx, ty);
      const sg = shadowCanvasGraphics(ctx, dilate, color);
      for (const id of ids) {
        const calls = this.shadows[id];
        for (let i = 0; i < calls.length; i += 2) sg[calls[i]]?.(...calls[i + 1]);
      }
      ctx.restore();
    };
    const shade = this.shadowCanvasTexture(width, height);
    const outCtx = shade.getContext();
    outCtx.setTransform(1, 0, 0, 1, 0, 0);
    outCtx.filter = 'none'; outCtx.globalAlpha = 1; outCtx.globalCompositeOperation = 'source-over';
    const mask = this.ensureShadowCanvas('_shadowMask', sw, sh);
    if (activeTiers.length === 1) {
      const tier = activeTiers[0], spec = this.shadowTiers[tier];
      mask.ctx.setTransform(1, 0, 0, 1, 0, 0); mask.ctx.clearRect(0, 0, sw, sh);
      replayInto(mask.ctx, byTier[tier], spec.width, css(this.shadowColor), ox + padPx, oy + padPx);
      outCtx.clearRect(0, 0, width, height);
      const blurPx = spec.softness * resolution;
      outCtx.filter = blurPx > 0.25 ? `blur(${blurPx.toFixed(2)}px)` : 'none';
      outCtx.globalAlpha = spec.alpha;
      outCtx.drawImage(mask.canvas, -padPx, -padPx);
      outCtx.filter = 'none'; outCtx.globalAlpha = 1;
      if (tier === 'roof' && floors.length) {
        outCtx.globalCompositeOperation = 'destination-out';
        replayInto(outCtx, floors, 0, '#000000', ox, oy);
        outCtx.globalCompositeOperation = 'source-over';
      }
    } else {
      const combined = this.ensureShadowCanvas('_shadowCombined', width, height, true);
      const tierBuf = this.ensureShadowCanvas('_shadowTier', width, height);
      combined.ctx.setTransform(1, 0, 0, 1, 0, 0);
      combined.ctx.globalCompositeOperation = 'source-over';
      combined.ctx.fillStyle = '#ffffff'; combined.ctx.fillRect(0, 0, width, height);
      for (const tier of activeTiers) {
        const spec = this.shadowTiers[tier];
        mask.ctx.setTransform(1, 0, 0, 1, 0, 0); mask.ctx.clearRect(0, 0, sw, sh);
        replayInto(mask.ctx, byTier[tier], spec.width, '#000000', ox + padPx, oy + padPx);
        tierBuf.ctx.setTransform(1, 0, 0, 1, 0, 0);
        tierBuf.ctx.filter = 'none'; tierBuf.ctx.globalAlpha = 1; tierBuf.ctx.globalCompositeOperation = 'source-over';
        tierBuf.ctx.fillStyle = '#ffffff'; tierBuf.ctx.fillRect(0, 0, width, height);
        const blurPx = spec.softness * resolution;
        tierBuf.ctx.filter = blurPx > 0.25 ? `blur(${blurPx.toFixed(2)}px)` : 'none';
        tierBuf.ctx.globalAlpha = spec.alpha;
        tierBuf.ctx.drawImage(mask.canvas, -padPx, -padPx);
        tierBuf.ctx.filter = 'none'; tierBuf.ctx.globalAlpha = 1;
        if (tier === 'roof' && floors.length) replayInto(tierBuf.ctx, floors, 0, '#ffffff', ox, oy);
        combined.ctx.globalCompositeOperation = 'darken';
        combined.ctx.drawImage(tierBuf.canvas, 0, 0);
      }
      combined.ctx.globalCompositeOperation = 'source-over';
      const img = combined.ctx.getImageData(0, 0, width, height), d = img.data;
      const sr = (this.shadowColor >> 16) & 255, sg = (this.shadowColor >> 8) & 255, sb = this.shadowColor & 255;
      for (let i = 0; i < d.length; i += 4) {
        const a = 255 - d[i];
        if (a) { d[i] = sr; d[i + 1] = sg; d[i + 2] = sb; d[i + 3] = a; }
        else { d[i + 3] = 0; }
      }
      outCtx.putImageData(img, 0, 0);
    }
    shade.refresh();
    return true;
  }
  /**
   * Show the tiles the camera can see, rasterise what they lack within a frame budget, and release
   * textures far from the view or at another level.
   */
  update(camera) {
    // worldView is only refreshed when the camera renders, a frame behind centerOn, so derive it here.
    const zoom = camera.zoom;
    const view = { width: camera.width / zoom, height: camera.height / zoom };
    view.x = camera.scrollX + camera.width / 2 - view.width / 2; view.y = camera.scrollY + camera.height / 2 - view.height / 2;
    // At least one texel per screen pixel, quantised so a window resize does not rebuild every tile.
    const resolution = Math.min(MAX_RESOLUTION, Math.max(MIN_RESOLUTION, Math.ceil(zoom * 16) / 16));
    const level = Math.max(0, Math.ceil(Math.log2(MIN_TILE_PIXELS / (CELL * zoom))));
    const span = CELL << level;
    const range = margin => ({ left: Math.floor(view.x / span) - margin, top: Math.floor(view.y / span) - margin, right: Math.floor((view.x + view.width) / span) + margin, bottom: Math.floor((view.y + view.height) / span) + margin });
    const shown = range(0), wanted = range(PREFETCH_TILES), kept = range(RETAIN_TILES);
    const within = (tile, r) => tile.tx >= r.left && tile.tx <= r.right && tile.ty >= r.top && tile.ty <= r.bottom;
    for (const cache of [this.tiles, this.overheadTiles]) for (const [key, tile] of cache) {
      if (tile.level !== level || !within(tile, kept)) {
        if (tile.group !== null && tile.texture) this.groups.get(tile.group).textures.delete(tile.texture);
        tile.texture?.destroy(); cache.delete(key);
      } else if (tile.texture) {
        const visible = within(tile, shown);
        if (tile.group === null) tile.texture.setVisible(visible);
        else {
          const group = this.groups.get(tile.group);
          tile.texture.overheadShown = visible;
          tile.texture.setVisible(visible && group.visible).setAlpha(group.alpha);
        }
      }
    }
    const centre = { x: (view.x + view.width / 2) / span, y: (view.y + view.height / 2) / span };
    // A face can cross four pixels without crossing a resolution bucket.
    // Each tile remembers the nearest wall on either side of that cutoff.
    // Round the stroke to a quarter tile texel. Keep the face decision at exact zoom.
    const stepsPerUnit = 4 * resolution;
    const pen = silhouetteWidth(Math.max(zoom, MIN_RESOLUTION));
    const walls = {
      width: Math.round(pen * stepsPerUnit) / stepsPerUnit,
      cutoff: silhouetteWidth(zoom) + 4 / zoom,
      detailed: zoom > 0.5,
    };
    const queue = [];
    for (let ty = wanted.top; ty <= wanted.bottom; ty++) for (let tx = wanted.left; tx <= wanted.right; tx++) {
      const key = `${level}:${tx}:${ty}`;
      let tile = this.tiles.get(key);
      if (!tile) this.tiles.set(key, tile = { level, tx, ty, group: null, texture: null, resolution: 0, empty: false });
      const visible = within(tile, shown);
      tile.texture?.setVisible(visible);
      // A visible hole first, then a visible tile at a stale resolution, then prefetch.
      const prior = tile.walls;
      const staleWall = prior && (prior.width !== walls.width || prior.detailed !== walls.detailed ||
        walls.cutoff <= prior.mergedMax || walls.cutoff > prior.faceMin);
      if (!tile.empty && (tile.resolution !== resolution || staleWall)) queue.push({ tile, visible, rank: visible ? tile.texture ? 1 : 0 : 2, distance: Math.hypot(tx + 0.5 - centre.x, ty + 0.5 - centre.y) });
      // Only materialise overhead groups that actually have art in this tile.
      const groups = new Set(), cells = 1 << level;
      for (let cy = ty * cells; cy < (ty + 1) * cells; cy++) for (let cx = tx * cells; cx < (tx + 1) * cells; cx++)
        for (const group of this.overheadByCell.get(`${cx},${cy}`)?.keys() || []) groups.add(group);
      for (const group of groups) {
        const overheadKey = `${group}:${key}`;
        let overheadTile = this.overheadTiles.get(overheadKey);
        if (!overheadTile) this.overheadTiles.set(overheadKey, overheadTile = { level, tx, ty, group, texture: null, resolution: 0, empty: false });
        const groupState = this.groups.get(group);
        if (overheadTile.texture) overheadTile.texture.overheadShown = visible;
        overheadTile.texture?.setVisible(visible && groupState.visible).setAlpha(groupState.alpha);
        const overheadPen = overheadTile.walls;
        const stalePen = overheadPen && (overheadPen.width !== walls.width || overheadPen.detailed !== walls.detailed);
        if (groupState.visible && !overheadTile.empty && (overheadTile.resolution !== resolution || stalePen))
          queue.push({ tile: overheadTile, visible, rank: visible ? overheadTile.texture ? 1 : 0 : 2, distance: Math.hypot(tx + 0.5 - centre.x, ty + 0.5 - centre.y) });
      }
    }
    queue.sort((a, b) => a.rank - b.rank || a.distance - b.distance);
    const started = performance.now();
    for (const [index, { tile, visible }] of queue.entries()) {
      if (index && performance.now() - started > BUILD_MS) break;
      this.rasterise(tile, resolution, walls);
      if (tile.group === null) tile.texture?.setVisible(visible);
      else {
        const group = this.groups.get(tile.group);
        if (tile.texture) {
          tile.texture.overheadShown = visible;
          tile.texture.setVisible(visible && group.visible).setAlpha(group.alpha);
        }
      }
    }
  }
}
