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
// Small enough that one tile of a whole-arena view, which replays hundreds of drawings, fits in a frame.
const MIN_TILE_PIXELS = 128;
// Tiles kept rasterised beyond the view, so walking into a tile rarely has to build it on that frame.
const PREFETCH_TILES = 1, RETAIN_TILES = 3;
// Tile building allowed per frame. At least one tile is built, the most urgent first.
const BUILD_MS = 8;
// Texels per world unit are multiples of 1/16, so a tile is always a whole number of texels.
const MIN_RESOLUTION = 1 / 16, MAX_RESOLUTION = 2;
// While the zoom moves, the tiles on screen are scaled until they are this far from the zoom they were drawn
// for. Once it has held for STILL_FRAMES they are redrawn for exactly that zoom (#1742).
const HOLD_RATIO = 1.5, STILL_FRAMES = 10;
// A replacement this far behind the camera is dropped for a nearer one rather than finished.
const ABANDON_RATIO = 2.25;
// Pulling back, the view outgrows a replacement drawn for where the camera is, so it is drawn for a zoom this
// far ahead. A camera that stops short gets its exact tiles once it is still.
const LEAD_RATIO = 1.5;
// A set at most this fine is kept beneath the others as the backdrop, since the whole map in it is a few
// megatexels. BACKDROP_ZOOM is what one is drawn for when the camera has not shown such a set yet.
const BACKDROP_RESOLUTION = 1 / 4, BACKDROP_ZOOM = 1 / 8;
// Each tile's texture overlaps its neighbours by one texel, or filtering blends its edge with nothing
// and the tile grid shows as faint seams. Drawings this close to a tile are drawn into it.
const SEAM = 1 / MIN_RESOLUTION;
// Each Graphics method a recorder accepts, recorded for replay into the tiles it touches.
const STATIC_DRAWS = ['fillStyle', 'lineStyle', 'fillPoints', 'strokePoints', 'fillRect', 'strokeRect', 'fillRoundedRect', 'strokeRoundedRect', 'lineBetween', 'fillCircle', 'fillEllipse', 'fillTriangle', 'beginPath', 'arc', 'strokePath'];
// The base plane is drawn in three layers: ground, then the ground-sitting shadows, then the objects standing
// on it (29.4 "Drawing planes"). Within a layer drawings replay in the order they were recorded.
// Two more come over the map's light (29.4.2): what glossy things throw back, then signs, so nothing covers a symbol a
// player reads and it keeps its colours.
const GROUND = 0, OBJECT = 1, SHINE = 2, SIGN = 3;
// Floor eraser marker for building shadows: erases every building's interior floor from the `roof` tier (#1695 B3, #1721).
export const SHADOW_FLOOR = 'floor';
const SHADOW_TEXTURE = 'tile-cache-shadow', LIGHT_TEXTURE = 'tile-cache-light', FINE_TEXTURE = 'tile-cache-light-fine';
// Where the map's light has a sharp edge, a tile samples it this many world units apart, on a canvas that holds any
// level 0 tile with its margins. Tiles drawn coarser than FINE_RESOLUTION can't show the difference.
const FINE_STEP = 2, FINE_SIZE = 320, FINE_RESOLUTION = 0.5;
// Art that comes into view already on screen fades in over what it replaces, for this many milliseconds (#1742).
const FADE_MS = 200;

/** How a tile is drawn at a zoom: its size, its texels per world unit, and the pen of its walls. */
function specFor(zoom) {
  // At least one texel per screen pixel, quantised so a window resize does not rebuild every tile.
  const resolution = Math.min(MAX_RESOLUTION, Math.max(MIN_RESOLUTION, Math.ceil(zoom * 16) / 16));
  const level = Math.max(0, Math.ceil(Math.log2(MIN_TILE_PIXELS / (CELL * zoom))));
  // Round the stroke to a quarter tile texel. Keep the face decision at exact zoom.
  const stepsPerUnit = 4 * resolution, pen = silhouetteWidth(Math.max(zoom, MIN_RESOLUTION));
  return { zoom, level, resolution, walls: {
    width: Math.round(pen * stepsPerUnit) / stepsPerUnit,
    cutoff: silhouetteWidth(zoom) + 4 / zoom,
    detailed: zoom > 0.5,
  } };
}
/** Tiles drawn for one zoom, shown and replaced together. */
const tileSet = spec => ({ spec, tiles: new Map(), overheadTiles: new Map() });
const tileKey = ({ level, tx, ty }) => `${level}:${tx}:${ty}`;
const isReady = tile => tile.empty || tile.resolution > 0;
/** Whether a drawn tile is no longer what `spec` would draw. */
function isStale(tile, { level, resolution, walls }) {
  if (tile.level !== level || !tile.empty && tile.resolution !== resolution) return true;
  // A face can cross four pixels without crossing a resolution bucket.
  // Each tile remembers the nearest wall on either side of that cutoff.
  const prior = tile.walls;
  return !!prior && (prior.width !== walls.width || prior.detailed !== walls.detailed
    || tile.group === null && (walls.cutoff <= prior.mergedMax || walls.cutoff > prior.faceMin));
}
const ratio = (a, b) => Math.max(a / b, b / a);

/**
 * A cache of baked static drawings. The base plane's tiles go beneath everything in `world`; each
 * overhead group (a roof, a tree's canopy) has tiles of its own in its layer's container, so the group
 * owns its alpha and visibility. It knows nothing of maps: it is handed boxes and draw calls.
 *
 * Tiles live in sets, each drawn for one zoom. `front` is on screen. When the zoom leaves it behind, `next` is
 * built out of sight and takes its place whole, so a view never mixes tiles of two zooms (#1742). `backdrop` is
 * a coarse set of ground alone, shown beneath only where `front` has a hole. `leaving` is the set `front` has just
 * replaced, kept beneath it while it fades in.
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
    for (const set of this.sets()) for (const cache of [set.tiles, set.overheadTiles]) for (const tile of cache.values()) tile.texture?.destroy();
    this.front = this.next = this.backdrop = this.leaving = null;
    /** Frames the zoom has held, and whether the last `update` left every tile it wants drawn for its exact zoom. */
    this.stillFrames = 0; this.zoom = 0; this.settled = false;
    this.setLight(null);
    if (this.fineImage) { this.fineImage.destroy(); this.scene.textures.remove(FINE_TEXTURE); this.fineImage = null; }
    this.drawings = []; this.drawingsByCell = new Map(); this.layerOf = [];
    this.shadows = []; this.shadowsByCell = new Map(); this.shadowTier = [];
    this.overheadDrawings = []; this.overheadByCell = new Map(); this.groups.clear();
  }
  /**
   * Multiply `baked` (`bakeMapLight`) into every tile drawn from here on, or nothing when it is null or neutral. Set it
   * after `reset`: tiles already drawn keep the light they have. Overhead groups take `roof`, the light on top of buildings.
   */
  setLight(baked, roof = baked) {
    const { textures } = this.scene;
    for (const light of new Set([this.light, this.roofLight])) if (light) { light.image.destroy(); textures.remove(light.key); }
    const load = (light, key) => {
      if (!light || light.neutral) return null;
      const texture = this.canvasTexture(key, light.cols, light.rows);
      texture.getContext().putImageData(new ImageData(light.data, light.cols, light.rows), 0, 0);
      texture.refresh();
      return { ...light, key, texture, blocks: new Map(), blend: light.bright ? this.brightBlend() : 'MULTIPLY', image: this.scene.make.image({ key, add: false }).setOrigin(0, 0) };
    };
    this.light = load(baked, LIGHT_TEXTURE);
    this.roofLight = roof === baked ? this.light : load(roof, `${LIGHT_TEXTURE}-roof`);
  }
  /** A fresh canvas texture. Textures belong to the whole game, so one a torn-down scene left behind is dropped first. */
  canvasTexture(key, width, height) {
    const { textures } = this.scene;
    if (textures.exists(key)) textures.remove(key);
    return textures.createCanvas(key, width, height);
  }
  /** Multiply by twice the texel, keeping the alpha beneath: how light past white is drawn. */
  brightBlend() {
    const { renderer } = this.scene, { gl } = renderer;
    return renderer.lastExitBrightBlend ??= renderer.addBlendMode([gl.DST_COLOR, gl.SRC_COLOR, gl.ZERO, gl.ONE], gl.FUNC_ADD);
  }
  /** Multiply a light into the capture of `texture`, whose first texel is at world `left`, `top`. */
  drawLight(texture, light, resolution, left, top, width, height) {
    const { size, cols, rows, fine } = light, near = [];
    if (fine?.size && resolution >= FINE_RESOLUTION) {
      const right = Math.min(cols - 1, Math.floor((left + width / resolution) / size)), bottom = Math.min(rows - 1, Math.floor((top + height / resolution) / size));
      for (let row = Math.max(0, Math.floor(top / size)); row <= bottom; row++) for (let col = Math.max(0, Math.floor(left / size)); col <= right; col++)
        if (fine.has(row * cols + col)) near.push({ row, col });
    }
    if (!near.length) { texture.batchDraw(light.image.setBlendMode(light.blend).setScale(size * resolution), -left * resolution, -top * resolution); return; }
    const { textures } = this.scene;
    this.fineImage ??= (this.canvasTexture(FINE_TEXTURE, FINE_SIZE, FINE_SIZE), this.scene.make.image({ key: FINE_TEXTURE, add: false }).setOrigin(0, 0));
    const canvas = textures.get(FINE_TEXTURE), ctx = canvas.getContext(), n = Math.ceil(size / FINE_STEP);
    // Aligned to the baked texels, so each fine one is a whole square of the canvas.
    const x0 = Math.floor(left / size) * size, y0 = Math.floor(top / size) * size;
    // Beyond the map there is no light to draw, so it leaves colours alone.
    ctx.fillStyle = light.bright ? '#808080' : '#ffffff'; ctx.fillRect(0, 0, FINE_SIZE, FINE_SIZE);
    ctx.drawImage(light.texture.getSourceImage(), -x0 / FINE_STEP, -y0 / FINE_STEP, cols * size / FINE_STEP, rows * size / FINE_STEP);
    for (const { row, col } of near) {
      const id = row * cols + col;
      let block = light.blocks.get(id);
      // Sampled once: a tile drawn again for another zoom takes the same light.
      if (!block) { light.blocks.set(id, block = new ImageData(n, n));
      for (let i = 0, k = 0; i < n; i++) for (let j = 0; j < n; j++, k += 4) {
        const c = light.texel(col * size + (j + 0.5) * FINE_STEP, row * size + (i + 0.5) * FINE_STEP);
        block.data[k] = c >> 16 & 255; block.data[k + 1] = c >> 8 & 255; block.data[k + 2] = c & 255; block.data[k + 3] = 255;
      } }
      ctx.putImageData(block, (col * size - x0) / FINE_STEP, (row * size - y0) / FINE_STEP);
    }
    canvas.refresh();
    texture.batchDraw(this.fineImage.setBlendMode(light.blend).setScale(FINE_STEP * resolution), (x0 - left) * resolution, (y0 - top) * resolution);
    count('work.fineLight', near.length);
  }
  sets() { return [this.front, this.next, this.backdrop, this.leaving].filter(Boolean); }
  /** The newest set's tiles: the replacement's while one is being built. */
  get tiles() { return (this.next ?? this.front)?.tiles ?? new Map(); }
  get overheadTiles() { return (this.next ?? this.front)?.overheadTiles ?? new Map(); }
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
  /** A recorder for the light a glossy thing throws back: over the lit objects, and under every sign. */
  recordShine(left, top, right, bottom) {
    this.layerOf[this.drawings.length] = SHINE;
    return this.index(this.drawings, this.drawingsByCell, left, top, right, bottom, null);
  }
  /** A recorder for a gameplay symbol: above the ground and objects, and never lit. */
  recordSign(left, top, right, bottom) {
    this.layerOf[this.drawings.length] = SIGN;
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
      // The backdrop lies beneath the other ground, and all ground beneath everything else in the world.
      else this.world.addAt(tile.texture, this.backdrop?.tiles.get(tileKey(tile)) === tile ? 0 : this.ground().length - 1);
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
    const shaded = shadowIds.size > 0
      && this.rasteriseShadows(width, height, resolution, ox, oy, [...shadowIds].sort((a, b) => a - b));
    // One capture for the whole tile: Phaser draws a capture on a clear buffer and copies it over at the end, so the
    // light has something to multiply only within it.
    tile.texture.clear().setScale(texel).beginDraw();
    const paint = list => { replay(drawings, list); tile.texture.batchDraw(g, ox, oy); g.clear(); };
    if (overhead) paint(sorted);
    else {
      paint(sorted.filter(id => this.layerOf[id] === GROUND));
      if (shaded) tile.texture.batchDraw(SHADOW_TEXTURE, 0, 0);
      paint(sorted.filter(id => this.layerOf[id] === OBJECT));
    }
    // Multiplying keeps the tile's own alpha, so the light never fills an empty part of it.
    const light = overhead ? this.roofLight : this.light;
    if (light) {
      this.drawLight(tile.texture, light, resolution, (pixelLeft - 1) * texel, (pixelTop - 1) * texel, width, height);
      // The copy at the end uses whichever blend is current, and must not multiply.
      this.scene.renderer.setBlendMode(0);
    }
    if (!overhead) paint([SHINE, SIGN].flatMap(layer => sorted.filter(id => this.layerOf[id] === layer)));
    tile.texture.endDraw();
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
  /** Every ground tile that has a texture, once each. */
  ground() { return [...new Set(this.sets().flatMap(set => [...set.tiles.values()]))].filter(tile => tile.texture); }
  /** Drop sets' tiles that no remaining set shares. */
  release(tiles) {
    const kept = new Set(this.sets().flatMap(set => [...set.tiles.values(), ...set.overheadTiles.values()]));
    for (const tile of tiles) {
      if (kept.has(tile) || !tile.texture) continue;
      if (tile.group !== null) this.groups.get(tile.group)?.textures.delete(tile.texture);
      tile.texture.destroy(); tile.texture = null;
    }
  }
  /** Start replacing `front` with a set for `spec`, taking over every tile already drawn that way. */
  retarget(spec) {
    const next = tileSet(spec), dropped = this.next;
    for (const set of this.sets()) for (const cache of ['tiles', 'overheadTiles']) for (const [key, tile] of set[cache])
      if (isReady(tile) && !isStale(tile, spec) && !next[cache].has(key)) next[cache].set(key, tile);
    this.next = next;
    if (dropped) this.release([...dropped.tiles.values(), ...dropped.overheadTiles.values()]);
  }
  /** Put the finished `next` on screen, keeping a coarse old set as the backdrop when it covers clearly more ground. */
  swap(bare) {
    const old = this.front, backdrop = this.backdrop;
    this.front = this.next; this.next = null; this.leaving = old;
    // Everything new fades in together. A tile the backdrop was already showing through a hole stays opaque.
    for (const cache of ['tiles', 'overheadTiles']) for (const [key, tile] of this.front[cache])
      if (old[cache].get(key) !== tile) tile.shown = bare && backdrop?.[cache].get(key) === tile ? 1 : 0;
    const area = set => set ? [...set.tiles.values()].filter(tile => tile.texture).length * 4 ** set.spec.level : 0;
    const keep = old.spec.resolution <= BACKDROP_RESOLUTION && area(old) > 1.5 * area(backdrop);
    if (keep) {
      // Its own map, since the backdrop goes on gaining tiles while the old set is leaving.
      this.backdrop = { spec: old.spec, tiles: new Map([...old.tiles].filter(([, tile]) => isReady(tile))), overheadTiles: new Map() };
      if (backdrop) this.release(backdrop.tiles.values());
    }
    // The backdrop goes beneath the leaving set, and the new one over both.
    for (const tile of this.backdrop?.tiles.values() ?? []) if (tile.texture) this.world.sendToBack(tile.texture);
    const top = this.ground().length - 1;
    for (const tile of this.front.tiles.values()) if (tile.texture) this.world.moveTo(tile.texture, top);
  }
  /**
   * Show the tiles the camera can see, rasterise what they lack within a frame budget, and release
   * textures far from the view. The camera's zoom applies at once; only the redrawing catches up.
   * `delta` is the milliseconds since the last frame.
   */
  update(camera, delta = 1000 / 60) {
    // worldView is only refreshed when the camera renders, a frame behind centerOn, so derive it here.
    const zoom = camera.zoom;
    const view = { width: camera.width / zoom, height: camera.height / zoom };
    view.x = camera.scrollX + camera.width / 2 - view.width / 2; view.y = camera.scrollY + camera.height / 2 - view.height / 2;
    const range = ({ level }, margin) => { const span = CELL << level; return { left: Math.floor(view.x / span) - margin, top: Math.floor(view.y / span) - margin, right: Math.floor((view.x + view.width) / span) + margin, bottom: Math.floor((view.y + view.height) / span) + margin }; };
    const within = (tile, r) => tile.tx >= r.left && tile.tx <= r.right && tile.ty >= r.top && tile.ty <= r.bottom;

    this.stillFrames = zoom === this.zoom ? this.stillFrames + 1 : 0;
    // A cut to the whole arena or to a player, not a camera on its way somewhere.
    const cut = ratio(zoom, this.zoom || zoom) > HOLD_RATIO;
    this.zoom = zoom;
    const spec = specFor(zoom), still = this.stillFrames >= STILL_FRAMES;
    // A set of another tile size can't be redirected in place, even with nothing drawn yet: its tiles are keyed by size.
    const stale = set => set.spec.level !== spec.level || [...set.tiles.values(), ...set.overheadTiles.values()].some(tile => isReady(tile) && isStale(tile, spec));
    this.front ??= tileSet(spec);
    const latest = this.next ?? this.front, drift = ratio(zoom, latest.spec.zoom);
    if (still) {
      if (stale(latest)) this.retarget(spec);
      else latest.spec = spec;
    } else if (drift > (this.next ? ABANDON_RATIO : HOLD_RATIO)) this.retarget(!cut && zoom < latest.spec.zoom ? specFor(zoom / LEAD_RATIO) : spec);
    for (const set of [this.front, this.next]) {
      if (!set) continue;
      const kept = range(set.spec, RETAIN_TILES), gone = [];
      for (const cache of [set.tiles, set.overheadTiles]) for (const [key, tile] of cache)
        if (!within(tile, kept)) { cache.delete(key); gone.push(tile); }
      if (gone.length) this.release(gone);
    }

    const queue = [];
    const ask = (set, tile, rank) => {
      const span = CELL << tile.level;
      queue.push({ set, tile, rank, distance: Math.hypot((tile.tx + 0.5) * span - view.x - view.width / 2, (tile.ty + 0.5) * span - view.y - view.height / 2) });
    };
    /** Queue what a set lacks within `margin` tiles of the view: holes in the view first, then prefetch. */
    const want = (set, margin, overhead = true) => {
      const { level } = set.spec, shown = range(set.spec, 0), wanted = range(set.spec, margin), cells = 1 << level;
      for (let ty = wanted.top; ty <= wanted.bottom; ty++) for (let tx = wanted.left; tx <= wanted.right; tx++) {
        const key = `${level}:${tx}:${ty}`;
        let tile = set.tiles.get(key);
        if (!tile) set.tiles.set(key, tile = { level, tx, ty, group: null, texture: null, resolution: 0, empty: false });
        const rank = within(tile, shown) ? 1 : 2;
        if (!isReady(tile)) ask(set, tile, rank);
        if (!overhead) continue;
        // Only materialise overhead groups that actually have art in this tile.
        const groups = new Set();
        for (let cy = ty * cells; cy < (ty + 1) * cells; cy++) for (let cx = tx * cells; cx < (tx + 1) * cells; cx++)
          for (const group of this.overheadByCell.get(`${cx},${cy}`)?.keys() || []) groups.add(group);
        for (const group of groups) {
          const overheadKey = `${group}:${key}`;
          let overheadTile = set.overheadTiles.get(overheadKey);
          if (!overheadTile) set.overheadTiles.set(overheadKey, overheadTile = { level, tx, ty, group, texture: null, resolution: 0, empty: false });
          if (this.groups.get(group).visible && !isReady(overheadTile)) ask(set, overheadTile, rank);
        }
      }
    };
    // The replacement needs only what is in view to take over; its surroundings are prefetched once it has.
    if (this.next) want(this.next, 0); else want(this.front, PREFETCH_TILES);
    const hole = (set = this.front) => {
      const r = range(set.spec, 0), { level } = set.spec;
      for (let ty = r.top; ty <= r.bottom; ty++) for (let tx = r.left; tx <= r.right; tx++) {
        const tile = set.tiles.get(`${level}:${tx}:${ty}`);
        if (!tile || !isReady(tile)) return true;
      }
      return false;
    };
    if (hole()) {
      if (this.next) this.backdrop ??= tileSet(specFor(BACKDROP_ZOOM));
      const before = queue.length;
      if (this.backdrop) want(this.backdrop, 0, false);
      for (let i = before; i < queue.length; i++) queue[i].rank = 0;
    }
    queue.sort((a, b) => a.rank - b.rank || a.distance - b.distance);
    const started = performance.now();
    let built = 0;
    for (const { set, tile } of queue) {
      if (built && performance.now() - started > BUILD_MS) break;
      this.rasterise(tile, set.spec.resolution, set.spec.walls);
      built++;
    }
    if (this.next && !queue.slice(built).some(({ set }) => set === this.next) && !this.leaving) this.swap(hole());

    // Show each set's tiles in view. A replacement stays hidden until it takes over. It goes first, because the
    // other sets may be showing tiles it has taken over from them.
    let fading = false;
    const inFront = range(this.front.spec, 0);
    for (const cache of [this.front.tiles, this.front.overheadTiles]) for (const tile of cache.values()) if (tile.texture) {
      // Art drawn before it is seen has nothing to fade in over. A replacement's is dealt with when it takes over.
      tile.shown = within(tile, inFront) ? Math.min(1, (tile.shown ?? 0) + Math.min(delta, 50) / FADE_MS) : 1;
      if (tile.shown < 1) fading = true;
    }
    const show = (set, shows) => {
      const shown = range(set.spec, 0);
      for (const cache of [set.tiles, set.overheadTiles]) for (const tile of cache.values()) {
        if (!tile.texture) continue;
        const visible = shows && within(tile, shown), group = tile.group === null ? null : this.groups.get(tile.group);
        // Two translucent copies of a fading roof would add up, so it changes over at once.
        const through = group && group.alpha < 1;
        const alpha = set === this.front && !through ? tile.shown : 1;
        if (group) tile.texture.overheadShown = visible && !(through && set === this.leaving);
        tile.texture.setVisible(visible && (!group || group.visible && tile.texture.overheadShown)).setAlpha(alpha * (group?.alpha ?? 1));
      }
    };
    if (this.next) show(this.next, false);
    if (this.backdrop) show(this.backdrop, hole() || fading && (!this.leaving || hole(this.leaving)));
    if (this.leaving) show(this.leaving, true);
    show(this.front, true);
    if (this.leaving && !fading) {
      const { tiles, overheadTiles } = this.leaving;
      this.leaving = null; this.release([...tiles.values(), ...overheadTiles.values()]);
    }
    this.settled = !this.next && !this.leaving && !fading && built === queue.length && still && !stale(this.front);
  }
}
