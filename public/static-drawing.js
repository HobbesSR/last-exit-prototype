import { windowSurface } from '/shared/view.ts';
import { insideMap, playableAreaRects, voidBoxes, voidEdges } from '/shared/playable-area.ts';
import { roofGroups, buildingRoofBorders, roofCellBorders, ROOF_OVERHANG, crownReach } from '/shared/view.ts';
import { mapExits } from '/shared/map/world.ts';
import { shapeOf, outline, bounds, clipPolygonToRect } from '/shared/shape.ts';
import { recordShine } from './material-light.js';
import { salvageRecipes } from './salvage-recipes.js';
import { isFreightObstacle, recordFreight, drawFreightRoofDetails } from './freight-drawing.js';
import { mix, groundShadowTiers } from './palette.js';
import { appearanceHash, resolveBuildingAppearance, resolveDeclaredRoofs, resolveObstacleAppearance, resolveGroundAppearance, recordAppearanceOps } from './appearance.js';
import { SHADOW_FLOOR } from './tile-cache.js';
import { boomCover, crownCover, roofCover } from './covers.js';
import { buildingShadow, obstacleShadow, obstacleShadowTier, fillShadow, shadowPad } from './ground-shadow.js';
import { ART_BINDINGS, FURNITURE_BINDINGS, TRANSIT_ART, decalBinding, runAccent, runBinding } from './art-catalog.js';
import { fitPoint, recordPoint, pointSize } from './point-drawer.js';
import { readPolygonSkin, drawPolygon, polygonBounds, recordPolygonEdge } from './polygon-drawer.js';
import { readOverdrawSkin } from './overdraw-drawer.js';
import { minimumSpan, contourStrength, stripeShare } from './silhouette-pen.js';
import { polygonExposure } from './polygon-exposure.js';
import { claimRunColliders, defaultRunTheme, obstacleRun } from '../shared/run-geometry.ts';
import { readRunSkin, missingRunPieces, recordRun } from './run-drawer.js';
import { resolveParams, polygonSkinWith } from './art-params.js';
import { resolveArtRole } from './appearance.js';
import { recordRubble, rubbleSkins, rubbleTone } from './rubble-skins.js';
import { tornOutline, tornEdges, tornSides, recordBreakScatter, recordBreakCaps, recordSeams, tornRoofReach, tornRoofSides, recordTornRoofEdge } from './broken-masonry.js';

// Skins are read from their compiled art once.
const skins = new WeakMap();
const skinOf = (entry, read) => { if (!skins.has(entry)) skins.set(entry, read(entry.art)); return skins.get(entry); };
// A polygon skin with its binding's parameters applied, once per binding and entry.
const boundSkins = new WeakMap();
function polygonSkinFor(entry, binding) {
  let byEntry = boundSkins.get(binding);
  if (!byEntry) boundSkins.set(binding, byEntry = new WeakMap());
  if (!byEntry.has(entry)) byEntry.set(entry, polygonSkinWith(skinOf(entry, readPolygonSkin), resolveParams(entry, binding)));
  return byEntry.get(entry);
}

// The map's static drawing: terrain, structures, fixtures, canopies and roofs, drawn once per map or
// restyle into recorders that a tile cache bakes (tile-cache.js). Nothing here runs per frame.

const obstacleFill = (o, ink) => o.kind === 'low-rubble' ? ink.rockMid : ink.crates[o.color || 0];
const boxOutline = box => outline({ ...box, kind: 'rect' });
const skinFor = (art, binding) => polygonSkinFor(art.get(binding.asset), binding);
/** An overdraw binding with its sheet and numbers, looked up once each however many walls and piles ask. */
const overdrawFor = art => {
  const found = new Map();
  return id => {
    if (!found.has(id)) { const binding = ART_BINDINGS[id], entry = art.get(binding.asset); found.set(id, { binding, skin: skinOf(entry, readOverdrawSkin), params: resolveParams(entry, binding) }); }
    return found.get(id);
  };
};
const groundSkin = (art, id) => skinFor(art, ART_BINDINGS[id]);
const wall = o => o.kind === 'building' || o.kind === 'ruin-wall';
const wallBinding = o => ART_BINDINGS[o.kind === 'building' ? 'wall.building' : 'wall.ruin'];
function obstaclePolygonBinding(o) {
  if (o.kind === 'low-rubble') return ART_BINDINGS['rubble.low'];
  if (wall(o)) return wallBinding(o);
  return o.points?.length || o.appearance?.crane ? ART_BINDINGS['polygon.plain'] : null;
}
/** The drawing of a piece of furniture. One this client doesn't know is drawn as a plain obstacle, and an unknown variant as the first. */
function furnitureBinding(o) {
  const furniture = o.appearance?.furniture, drawings = furniture && FURNITURE_BINDINGS[furniture.piece];
  return drawings ? ART_BINDINGS[drawings[furniture.variant] ?? drawings[0]] : null;
}
const rectSide = ['N', 'E', 'S', 'W'];
const visualOverhang = roof => Math.min(roof.overhang ?? ROOF_OVERHANG, ROOF_OVERHANG);

/**
 * The edges of void that ground closes in: a sealed middle or a hole in the map, never the outside all round it. Boxes that
 * touch along a side are one void.
 */
function pocketEdges(map) {
  const boxes = voidBoxes(map), outer = new Set(boxes.filter(b => b.x <= 0 || b.y <= 0 || b.x + b.w >= map.width || b.y + b.h >= map.height));
  const touches = (a, b) => (a.x + a.w === b.x || b.x + b.w === a.x) && a.y < b.y + b.h && b.y < a.y + a.h
    || (a.y + a.h === b.y || b.y + b.h === a.y) && a.x < b.x + b.w && b.x < a.x + a.w;
  for (const a of outer) for (const b of boxes) if (!outer.has(b) && touches(a, b)) outer.add(b);
  const pockets = boxes.filter(b => !outer.has(b)), within = (x, y) => pockets.some(b => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h);
  return pockets.length ? { within, edges: voidEdges(map).filter(e => within((e.x1 + e.x2) / 2 + e.nx, (e.y1 + e.y2) / 2 + e.ny)) } : null;
}

/**
 * A pocket of void beside a roof is a tower above it, so its edge is drawn again over the roof: the shadow on the roof and the
 * coping over the eave (#1835). It fades with the roof, and the same edge on the ground takes over.
 */
function recordPocketEdges(cache, key, group, roof, pockets, skin, color) {
  const bands = skin.bands.filter(b => b.kind === 'band'), coping = bands.filter(b => b.d0 >= 0), shadow = bands.filter(b => b.d0 < 0), reach = Math.max(...coping.map(b => b.d1)), cast = -Math.min(...shadow.map(b => b.d0));
  const record = (...box) => cache.record(...box, key);
  for (const c of roof.cells) {
    const { x, y, w, h } = cellBox(roof, c);
    for (const [nx, ny, x1, y1, x2, y2] of [[0, -1, x, y, x + w, y], [0, 1, x, y + h, x + w, y + h], [-1, 0, x, y, x, y + h], [1, 0, x + w, y, x + w, y + h]]) {
      if (!pockets.edges.some(e => e.nx === nx && e.ny === ny && e.x1 <= x1 && e.x2 >= x2 && e.y1 <= y1 && e.y2 >= y2)) continue;
      growGroup(group, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }, reach + 1);
      recordPolygonEdge(record, { x1, y1, x2, y2, nx, ny }, skin, color);
      // The coping carries on round a corner of the roof that stands into the pocket.
      const [tx, ty] = [Math.sign(x2 - x1), Math.sign(y2 - y1)];
      for (const [px, py, s] of [[x1, y1, -1], [x2, y2, 1]]) if (pockets.within(px + s * tx - nx, py + s * ty - ny) && pockets.within(px + s * tx + nx, py + s * ty + ny))
        recordPolygonEdge(record, { x1: px, y1: py, x2: px + s * tx * reach, y2: py + s * ty * reach, nx, ny }, { ...skin, bands: coping }, color);
    }
    // A cell that meets the pocket only at its corner holds the turn of the shadow, on its own roof so it fades with it.
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const cx = sx < 0 ? x : x + w, cy = sy < 0 ? y : y + h;
      if (pockets.within(cx + sx, cy + sy) && !pockets.within(cx + sx, cy - sy) && !pockets.within(cx - sx, cy + sy))
        recordPolygonEdge(record, { x1: Math.min(cx, cx - sx * cast), y1: cy, x2: Math.max(cx, cx - sx * cast), y2: cy, nx: 0, ny: sy }, { ...skin, bands: shadow }, color);
    }
  }
}

// Paint into the host tile first so its eave occludes the inner glass, even mid-fade.
function recordExteriorPanes(cache, key, group, decals, reach, ink) {
  if (!decals) return;
  for (const d of decals) {
    const along = d.side === 'N' || d.side === 'S';
    const edge = d.side === 'S' ? d.y : d.side === 'N' ? d.y + d.h : d.side === 'E' ? d.x : d.x + d.w;
    const sign = d.side === 'S' || d.side === 'E' ? 1 : -1;
    const length = along ? d.w : d.h;
    const outside = edge + sign * (reach + 1);
    const pane = along ? { x: d.x, y: outside - 4, w: length, h: 8 }
      : { x: outside - 4, y: d.y, w: 8, h: length };
    growGroup(group, pane, 8);
    cache.recordWall(pane, Infinity, (g, width, merged, detailed) => {
      g.fillStyle(mix(ink.glass, ink.background, 0.2)); g.fillRect(pane.x, pane.y, pane.w, pane.h);
      g.lineStyle(width, mix(ink.glass, ink.background, 0.7)); g.strokeRect(pane.x, pane.y, pane.w, pane.h);
      if (detailed) {
        g.lineStyle(1, 0xffffff, 0.28);
        if (along) g.lineBetween(pane.x + length * 0.2, pane.y + 6, pane.x + length * 0.34, pane.y + 2);
        else g.lineBetween(pane.x + 2, pane.y + length * 0.34, pane.x + 6, pane.y + length * 0.2);
      }
    }, key);
  }
}

function recordRoofPolygon(cache, key, points, skin, color, exposed) {
  const box = polygonBounds(points, skin);
  cache.recordWall(box, Infinity, (g, width, merged, detailed) => {
    const bands = skin.bands.map(band => band.id === 'rim' ? { ...band, width } : band);
    drawPolygon(g, points, { ...skin, bands, pattern: detailed ? skin.pattern : null }, color, exposed);
  }, key);
}

// Static salvage marks sit inside the collision silhouette and are suppressed at distant LOD.
// Coordinates follow the placed angle, so the same art serves either bank direction.
export function drawSalvageDetails(g, points, salvage, ink) {
  // Recover the face box in local axes. A world AABB would stretch the
  // straps and let them escape the silhouette on diagonal runs.
  const angle = salvage.angle ?? (salvage.turned ? Math.PI / 2 : 0);
  const c = Math.cos(angle), s = Math.sin(angle);
  const xs = points.map(p => p.x * c + p.y * s);
  const ys = points.map(p => p.y * c - p.x * s);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
  const at = (x, y) => {
    const u = left + x * width, v = top + y * height;
    return { x: u * c - v * s, y: u * s + v * c };
  };
  for (const mark of salvageRecipes[salvage.piece]?.[salvage.variant] ?? []) {
    g.fillStyle(typeof mark.color === 'string' ? ink[mark.color] : mark.color, mark.alpha);
    if (mark.points) {
      g.fillPoints(mark.points.map(([x, y]) => at(x, y)), true);
    } else {
      const centre = at(mark.x, mark.y);
      g.fillCircle(centre.x, centre.y, Math.min(width, height) * mark.radius);
    }
  }
}

function recordPolygon(record, points, skin, color, exposed, options) {
  const b = polygonBounds(points, skin, options);
  drawPolygon(record(b.x - 1, b.y - 1, b.x + b.w + 1, b.y + b.h + 1), points, skin, color, exposed, options);
}

// Short, inset material breaks follow rectangular wall bodies. Their world-space
// phase carries through adjacent members and tile boundaries without making a jamb.
function wallMaterialBreaks(g, points, color) {
  if (points.length !== 4) return;
  const edges = points.map((p, i) => {
    const q = points[(i + 1) % points.length];
    return { x: q.x - p.x, y: q.y - p.y, length: Math.hypot(q.x - p.x, q.y - p.y) };
  });
  const index = edges[0].length >= edges[1].length ? 0 : 1;
  const long = edges[index], across = edges[(index + 1) % 4];
  if (long.length < 48 || across.length < 8 || Math.abs(long.x * across.x + long.y * across.y) > 1e-6) return;
  const u = { x: long.x / long.length, y: long.y / long.length };
  const start = points[index], phase = start.x * u.x + start.y * u.y;
  g.lineStyle(1, color('surface.accent'), 0.3);
  for (let distance = Math.ceil((phase + 8) / 64) * 64 - phase; distance < long.length - 8; distance += 64) {
    const x = start.x + u.x * distance + across.x * 0.35;
    const y = start.y + u.y * distance + across.y * 0.35;
    g.lineBetween(x, y, x + across.x * 0.3, y + across.y * 0.3);
  }
}

/**
 * A wall's colors at a distance (11.2.2), inferred once from how wide its skin draws each part. Once its stripes
 * are too fine to draw, the face takes their share of color, and once the pen covers most of the wall (`merged`),
 * the contour gives way to that face, which also takes the share of `rims`, the bands along one side. Returns the `color(role)` for a tile's pen.
 */
export function wallColor(skin, contour, stripes, color, thickness, rims = []) {
  const face = color(skin.fill.role), line = color(contour.role);
  const far = stripes.reduce((c, b) => mix(c, color(b.role), b.alpha * stripeShare(thickness, b.width)), face);
  const farthest = rims.reduce((c, b) => mix(c, color(b.role), b.alpha * stripeShare(thickness, b.width / 2)), far);
  return (width, merged, detailed) => {
    const plain = merged ? farthest : detailed ? face : far;
    const ink = merged ? mix(plain, line, contourStrength(thickness, width)) : line;
    return role => role === skin.fill.role ? plain : role === contour.role ? ink : color(role);
  };
}

// Walls retain the same exposed spans at every scale. The face and the
// centered outline are chosen together when a tile is built (11.2).
function recordWall(cache, points, skin, color, exposed, accent, faces = null, thickness = minimumSpan(points)) {
  const outline = skin.bands.find(b => b.id === 'outline' || b.id === 'ruin-edge');
  const details = skin.bands.filter(b => b !== outline);
  const bounds = polygonBounds(points, skin, { accent });
  const paint = wallColor(skin, outline, details.filter(b => b.kind === 'line'), color, thickness,
    accent ? skin.accents.map(b => ({ ...b, alpha: b.alpha * (accent.alpha ?? 1) })) : []);
  cache.recordWall(bounds, thickness, (g, width, merged, detailed) => {
    const contour = { ...outline, width, d: 0 };
    const bands = detailed && !merged ? [...details, contour] : [contour];
    drawPolygon(g, points, { ...skin, bands }, paint(width, merged, detailed), exposed, { accent: merged ? null : accent });
    if (detailed && !merged) {
      if (faces) faces(g);
      else wallMaterialBreaks(g, points, color);
    }
  });
}

function recordMark(cache, art, mark, ink, group = null, clip = null) {
  const binding = ART_BINDINGS[mark.binding];
  const entry = art.get(binding.asset);
  const box = mark.box;
  return recordPoint(cache, entry, binding, { x: box.x + box.w / 2, y: box.y + box.h / 2 },
    { ...mark.context, ink }, box, null, { group, angle: mark.angle ?? 0, clip });
}

function recordFloorMarks(cache, art, marks, ink, fallbackBounds) {
  const ops = [];
  for (const item of marks) {
    if (item.binding) recordMark(cache, art, item, ink);
    else ops.push(item);
  }
  if (ops.length) {
    const g = cache.recordGround(fallbackBounds.x, fallbackBounds.y, fallbackBounds.x + fallbackBounds.w, fallbackBounds.y + fallbackBounds.h);
    recordAppearanceOps(g, ops);
  }
}

const edgeExposure = (border, start, len, reverse) => {
  if (border.hasNeighbor || !border.exposed.length) return false;
  if (border.exposed.length === 1 && border.exposed[0].start <= start + 1e-6 && border.exposed[0].end >= start + len - 1e-6) return true;
  return reverse
    ? border.exposed.slice().reverse().map(s => [(start + len - s.end) / len, (start + len - s.start) / len])
    : border.exposed.map(s => [(s.start - start) / len, (s.end - start) / len]);
};

function roofExposure({ x, y, w, h }, b) {
  return [edgeExposure(b.n, x, w, false), edgeExposure(b.e, y, h, false),
    edgeExposure(b.s, x, w, true), edgeExposure(b.w, y, h, true)];
}

function cellBox(roof, cell) {
  return { x: roof.origin.x + cell.x * roof.cellSize, y: roof.origin.y + cell.y * roof.cellSize,
    w: roof.cellSize, h: roof.cellSize };
}

function roofCellsCover(roof, cellSet, x, y, w, h) {
  const c0 = Math.floor((x - roof.origin.x + 1e-6) / roof.cellSize);
  const c1 = Math.floor((x + w - roof.origin.x - 1e-6) / roof.cellSize);
  const r0 = Math.floor((y - roof.origin.y + 1e-6) / roof.cellSize);
  const r1 = Math.floor((y + h - roof.origin.y - 1e-6) / roof.cellSize);
  for (let cy = r0; cy <= r1; cy++) for (let cx = c0; cx <= c1; cx++) if (!cellSet.has(`${cx},${cy}`)) return false;
  return true;
}

// Work in fitted world coordinates once, before the overhead cache records the mark.
// Keep signs whole. Cut wear fills at the deck and drop unsupported hairlines rather
// than stroking a new outline along every clipped cell boundary.
function clipRoofMark(roof, cells, sign, { bounds: { x, y, w, h }, items }) {
  if (roofCellsCover(roof, cells, x, y, w, h)) return items;
  if (sign) return [];
  const boxes = roof.cells.map(c => cellBox(roof, c)).filter(b =>
    b.x < x + w && b.x + b.w > x && b.y < y + h && b.y + b.h > y);
  const result = [];
  for (const { shape, map } of items) {
    const paths = shape.subpaths.map(path => ({ ...path, points: path.points.map(map) }));
    if (shape.fill) {
      const subpaths = [];
      for (const path of paths) for (const box of boxes) {
        const points = clipPolygonToRect(path.points, box);
        if (points.length >= 3) subpaths.push({ points, closed: true });
      }
      if (subpaths.length) result.push({ shape: { fill: shape.fill, subpaths } });
    }
    if (shape.stroke) {
      const pad = shape.stroke.width / 2;
      const subpaths = paths.filter(({ points }) => {
        const box = bounds({ kind: 'polygon', x: 0, y: 0, points });
        return roofCellsCover(roof, cells, box.x - pad, box.y - pad, box.w + 2 * pad, box.h + 2 * pad);
      });
      if (subpaths.length) result.push({ shape: { stroke: shape.stroke, subpaths } });
    }
  }
  return result;
}

const VENT_INSET = 10;
const VENT_OFFSET = 70;

function declaredRoofVentBox(roof, ventSize, cellSet) {
  const { w, h } = ventSize;
  if (roof.bounds.w < VENT_OFFSET + w + VENT_INSET || roof.bounds.h < VENT_OFFSET + h + VENT_INSET || !roof.cells.length) return null;
  const px = roof.bounds.x + VENT_OFFSET, py = roof.bounds.y + VENT_OFFSET;
  if (roofCellsCover(roof, cellSet, px, py, w, h)) return { x: px, y: py, w, h };
  for (const c of roof.cells) {
    const x = roof.origin.x + c.x * roof.cellSize + VENT_INSET;
    const y = roof.origin.y + c.y * roof.cellSize + VENT_INSET;
    if (x + w + VENT_INSET <= roof.bounds.x + roof.bounds.w
      && y + h + VENT_INSET <= roof.bounds.y + roof.bounds.h
      && roofCellsCover(roof, cellSet, x, y, w, h)) {
      return { x, y, w, h };
    }
  }
  return null;
}

function buildingRoofVentBox(building, ventSize) {
  const { w, h } = ventSize;
  if (building.w < VENT_OFFSET + w + VENT_INSET || building.h < VENT_OFFSET + h + VENT_INSET) return null;
  return { x: building.x + VENT_OFFSET, y: building.y + VENT_OFFSET, w, h };
}

const reportedPieces = new WeakMap();

function recordRunArt(record, { art, ink, overrides }, { outline, binding, thickness, kind = outline.runKind }, resolved, wallCache, materialFallback) {
  const entry = art.get(binding.asset), skin = skinOf(entry, readRunSkin);
  let reported = reportedPieces.get(skin);
  if (!reported) reportedPieces.set(skin, reported = new Set());
  for (const name of missingRunPieces(outline, skin)) if (!reported.has(name)) {
    reported.add(name);
    console.warn(`${skin.file}: missing Run piece "${name}"; drawing the default stretch or gap.`);
  }
  const surface = resolved && { fill: resolved.fill, outline: resolved.outline,
    accent: resolved[runAccent(kind)] };
  const context = { ink, material: outline.material, materialFallback, surface, overrides };
  // Repeated posts and rails share the same material and swatch expressions for this run.
  const colors = new Map();
  const role = name => {
    if (!colors.has(name)) colors.set(name, resolveArtRole(name, context));
    return colors.get(name);
  };
  const params = resolveParams(entry, binding);
  const solid = kind === 'ruin' || kind === 'hedge' || kind === 'pipe';
  recordRun({ record, wallCache: solid ? wallCache : null, contourRole: entry.lod.outer }, outline, skin, role, thickness, params);
}

/** Make a roof group's texture reach `box` and `pad` round it. */
function growGroup(group, box, pad) {
  const b = group.bounds, right = Math.max(b.x + b.w, box.x + box.w + pad), bottom = Math.max(b.y + b.h, box.y + box.h + pad);
  b.x = Math.min(b.x, box.x - pad); b.y = Math.min(b.y, box.y - pad);
  b.w = right - b.x; b.h = bottom - b.y;
}

/** Whether an awning hangs over the whole of a window: from the same side of the building, and past both ends of the glass. */
function coversWindow(a, d) {
  if (a.side !== d.side || a.x >= d.x + d.w || d.x >= a.x + a.w || a.y >= d.y + d.h || d.y >= a.y + a.h) return false;
  return d.side === 'N' || d.side === 'S' ? a.x <= d.x && a.x + a.w >= d.x + d.w : a.y <= d.y && a.y + a.h >= d.y + d.h;
}

/** An awning as a run along its wall, in the paint its theme names. It goes into its roof's group first, so the eave covers its back edge. */
function recordAwning(cache, key, group, { art, ink, overrides }, d) {
  const x = d.x + d.w / 2, y = d.y + d.h / 2, [ends, thickness] = {
    S: [[d.x, y, d.x + d.w, y], d.h], N: [[d.x + d.w, y, d.x, y], d.h], E: [[x, d.y + d.h, x, d.y], d.w], W: [[x, d.y, x, d.y + d.h], d.w],
  }[d.side];
  const length = Math.hypot(ends[2] - ends[0], ends[3] - ends[1]), binding = decalBinding(d), entry = art.get(binding.asset), skin = skinOf(entry, readRunSkin);
  // The two rounded ends are pictures; the canvas between them is the run.
  const { x0, x1 } = skin.pieces.get('start'), span = Math.min(x1 - x0, length / 2), last = length - span;
  const outline = { points: [{ x: ends[0], y: ends[1] }, { x: ends[2], y: ends[3] }], closed: false,
    gaps: [{ at: 0, span: span - 0.5 }, { at: last + 0.5, span: span - 0.5 }], pieces: [{ name: 'start', at: 0, span }, { name: 'end', at: last, span }] };
  const context = { ink, material: d.theme, overrides };
  // Far out only the silhouette is left (11.2 "One pen per view").
  let detailed = true;
  const wallCache = { recordWall: (box, _thickness, draw) => cache.recordWall(box, Infinity, (g, pen, _merged, near) => { detailed = near; draw(g, pen, false); }, key) };
  growGroup(group, d, 8);
  recordRun({ wallCache, contourRole: entry.lod.outer }, outline, skin, role => resolveArtRole(!detailed && role !== entry.lod.outer ? 'material' : role, context), thickness, resolveParams(entry, binding));
}

/** Smashed glass along a gap: one picture, or two well apart along a long gap, since pieces evenly spaced read as beads (11.2.2). */
function recordBrokenWindow(cache, entry, binding, d, ink, angle) {
  const along = d.side === 'N' || d.side === 'S', length = along ? d.w : d.h, art = pointSize(entry);
  const count = Math.max(1, Math.round(length / (art.w * 2))), step = length / count, wide = Math.min(step, art.w), out = d.side === 'S' || d.side === 'E' ? 1 : -1;
  const edge = d.side === 'S' ? d.y : d.side === 'N' ? d.y + d.h : d.side === 'E' ? d.x : d.x + d.w;
  for (let i = 0; i < count; i++) {
    const at = (along ? d.x : d.y) + step * (i + 0.5), across = edge + out * art.h / 2, [x, y] = along ? [at, across] : [across, at];
    recordPoint(cache, entry, binding, { x, y }, { ink }, { x: x - wide / 2, y: y - art.h / 2, w: wide, h: art.h }, null, { angle });
  }
}

/**
 * Record the map's static drawings into `cache` in `ink` and the art options, with `art` the compiled catalog
 * (`compileCatalog`), and its labels through
 * `label(x, y, text, color, size)`. `priorGroups` carries roof and canopy fades over a restyle; a new
 * map starts them afresh. Returns the roof groups the frame fades and what it reads to fade them.
 */
export function recordStatic(cache, map, style, priorGroups, label) {
  const { ink, palette, lighting, wear, overrides, art } = style;
  const buildingsById = new Map((map.buildings || []).map(b => [b.id, b])), artOpts = { palette, lighting, wear, overrides, buildingsById, art }; let g;
  const ground = cache.recordGround.bind(cache);
  const objects = cache.record.bind(cache);
  const roofs = new Map();
  for (const { x, y, w, h } of playableAreaRects(map.playableArea)) {
    const cw = Math.min(map.width, x + w) - x, ch = Math.min(map.height, y + h) - y;
    if (cw > 0 && ch > 0) cache.recordGround(x, y, x + cw, y + ch).fillStyle(ink.ground).fillRect(x, y, cw, ch);
  }
  const voidSkin = groundSkin(art, 'void');
  const themeRole = role => resolveArtRole(role, { ink });
  // The box decomposition fills the void. Only its playable perimeter receives the tall structure's edge profile.
  for (const box of voidBoxes(map)) recordPolygon(ground, boxOutline(box), voidSkin, themeRole, null, { edges: false });
  for (const edge of voidEdges(map)) recordPolygonEdge(ground, edge, voidSkin, themeRole);
  for (let i = 0; i < 430; i++) {
    const x = (i * 479 + map.seed * 7) % map.width, y = (i * 193 + map.seed * 13) % map.height;
    if (!insideMap(map, x, y, 5)) continue;
    g = cache.recordGround(x - 8, y - 8, x + 4, y + 6);
    g.lineStyle(2, ink.tuft, 0.55); g.lineBetween(x - 3, y + 3, x - 5, y - 3); g.lineBetween(x, y + 3, x + 2, y - 5);
  }
  for (const h of map.hazards) {
    recordPolygon(ground, boxOutline(h), groundSkin(art, 'hazard'), themeRole);
  }
  // Floors go down before the obstacles: tiles replay drawings in the order recorded, so a floor
  // recorded after the walls painted over every interior wall and left only the doors showing.
  for (const building of map.buildings || []) {
    const resolved = resolveBuildingAppearance(building, map.appearance, artOpts);
    const { x, y, w, h } = building;
    if (w > 36 && h > 36) {
      const floor = boxOutline({ x: x + 18, y: y + 18, w: w - 36, h: h - 36 });
      recordPolygon(ground, floor, groundSkin(art, 'floor'), role => resolveArtRole(role, { ink, surface: { fill: resolved.floorFill } }));
    }
    if (resolved.floorMarks.length) recordFloorMarks(cache, art, resolved.floorMarks, ink, { x, y, w, h });
  }
  // Static ground-plane material, commercial markings, neglect, competition scars and static washes (29.4).
  const groundAppearance = resolveGroundAppearance(map.appearance, artOpts);
  const paving = groundAppearance.filter(item => item.layer === 'paving').map(item => ({ key: item, points: boxOutline(item.surface) }));
  const pavingEdges = polygonExposure(paving);
  for (const { key: item, points } of paving) {
    const skin = groundSkin(art, item.curb === null ? 'paving' : 'paving.curb');
    for (const sample of item.ops) {
      const color = role => resolveArtRole(role, { ink, surface: { fill: sample.color } });
      recordPolygon(ground, boxOutline(sample), skin, color, null, { fillAlpha: sample.alpha, edges: false });
    }
    if (skin.bands.length) {
      const color = role => resolveArtRole(role, { ink, surface: { fill: item.ops[0].color, outline: item.curb ?? undefined } });
      recordPolygon(ground, points, skin, color, pavingEdges.get(item), { body: false });
    }
  }
  for (const item of groundAppearance) {
    if (item.layer === 'paving') continue;
    if (item.mark) { recordMark(cache, art, item.mark, ink); continue; }
    const b = item.bounds;
    recordAppearanceOps(cache.recordGround(b.x, b.y, b.x + b.w, b.y + b.h), item.ops);
  }
  // Save only exterior panes for the overhead pass, after roof groups exist.
  const exteriorPanes = new Map(), awnings = (map.decals || []).filter(d => d.marks === 'awning'), hung = new Map();
  for (const d of map.decals || []) {
    if (d.marks === 'awning') continue; // hung over its window, below
    if (d.marks === 'window' && d.theme !== 'broken') {
      const surface = windowSurface(map, d);
      if (surface === 'shared') continue;
      // An awning hangs over the glass from the same roof, so no pane is seen past the eave there.
      const awning = surface !== 'ground' && awnings.find(a => coversWindow(a, d));
      if (awning) {
        if (![...hung.values()].some(over => over.includes(awning))) hung.set(surface.id, [...hung.get(surface.id) ?? [], awning]);
        continue;
      }
      if (surface !== 'ground') {
        if (!exteriorPanes.has(surface.id)) exteriorPanes.set(surface.id, []);
        exteriorPanes.get(surface.id).push(d);
        continue;
      }
    }
    const binding = decalBinding(d), entry = art.get(binding.asset);
    const along = d.side === 'N' || d.side === 'S', length = along ? d.w : d.h, depth = Math.min(24, along ? d.h : d.w);
    const cx = along ? d.x + d.w / 2 : d.side === 'E' ? d.x + depth / 2 : d.x + d.w - depth / 2;
    const cy = !along ? d.y + d.h / 2 : d.side === 'S' ? d.y + depth / 2 : d.y + d.h - depth / 2;
    const angle = d.side === 'S' ? 0 : d.side === 'N' ? Math.PI : d.side === 'E' ? -Math.PI / 2 : Math.PI / 2;
    if (d.theme === 'broken') { recordBrokenWindow(cache, entry, binding, d, ink, angle); continue; }
    recordPoint(cache, entry, binding, { x: cx, y: cy }, { ink, theme: d.theme },
      { x: cx - length / 2, y: cy - depth / 2, w: length, h: depth }, null, { angle });
  }
  const roofMembers = roofGroups(map);
  const freightRoofs = (map.roofs ?? []).filter(roof => roof.appearance?.freightPaint);
  // Authored runs replace their own collider art. Colliders still cast separately about their own centres.
  // Each full-size car's open boot, by obstacle id: drawn once a match opens it (`drawOpenedTrunks`).
  const openBoots = new Map();
  const runs = [], shadows = new Map(), runDrawn = new Set(), colliderRuns = new Map();
  for (const outline of map.appearance?.outlines ?? []) if (!outline.closed) {
    const binding = runBinding(outline.runKind, outline.theme);
    const { claimed, thickness } = claimRunColliders(outline, map.obstacles);
    for (const o of claimed) {
      runDrawn.add(o);
      shadows.set(o, { tier: binding.shadow?.tier ?? null, footprint: true });
    }
    runs.push({ outline, binding, thickness, sample: [...claimed][0] });
  }
  const polygons = new Map();
  const joined = [];
  // `roofCovers` are the roofs' own among `covers`, by roof or building id, for the fog query (`roofReveal`).
  const covers = [], roofCovers = new Map();
  const addRoofCover = (id, cover) => { covers.push(cover); roofCovers.set(id, cover); };
  for (const o of map.obstacles) {
    if (runDrawn.has(o)) continue;
    // Tuck the pin beneath both the post and the leaf.
    if (o.appearance?.freightHinge) recordFreightHinge(cache, art, ink, o);
    const run = obstacleRun(o);
    if (run) {
      const binding = runBinding(run.kind, o.appearance?.theme ?? defaultRunTheme(o.kind, run.kind));
      colliderRuns.set(o, { ...run, binding });
      shadows.set(o, { tier: binding.shadow?.tier ?? null, footprint: true });
      continue;
    }
    if (o.appearance?.car || furnitureBinding(o) || o.kind === 'concrete-barrier') {
      // The fitted point art casts its own shadow: a car's inset wheel wells, a desk's chair.
      shadows.set(o, { tier: null });
      continue;
    }
    const binding = obstaclePolygonBinding(o);
    if (binding) {
      const polygon = { key: o, points: outline(shapeOf(o)), binding };
      polygons.set(o, polygon);
      shadows.set(o, { tier: binding.shadow?.tier ?? null, footprint: false });
      joined.push(polygon);
    } else if (o.kind === 'window') joined.push({ key: o, points: outline(shapeOf(o)) });
  }
  const obstacleEdges = polygonExposure(joined);
  const coveredBuildingIds = new Set(map.roofs?.map(r => r.buildingId).filter(Boolean));
  const plainBorders = new Map();
  for (const building of map.buildings || []) {
    if (!coveredBuildingIds.has(building.id)) plainBorders.set(building, buildingRoofBorders(building, map));
  }
  // Broken walls, and the piles that may rest against them (#1830).
  const masonry = map.obstacles.filter(o => wall(o) && o.w && o.h && !o.points?.length);
  const wallFill = o => obstacleAppearance(o, map.appearance, artOpts)?.fill ?? (o.kind === 'building' ? ink.wall : ink.ruin);
  const overdraw = overdrawFor(art);
  recordBreakScatter(cache, masonry, wallFill, ink, overdraw);
  const skinned = rubbleSkins(map.obstacles);
  recordGroundShadows(cache, map, ink, groundShadowTiers(palette), buildingsById, plainBorders, shadows, hung);
  recordBreakCaps(cache, masonry, wallFill, ink, overdraw);
  for (const run of runs) {
    const { binding, sample } = run;
    const resolved = sample && resolveObstacleAppearance(sample, map.appearance, artOpts);
    recordRunArt(binding.plane === 'ground' ? ground : objects, style, run, resolved, cache);
  }
  for (const o of map.obstacles) {
    if (runDrawn.has(o)) continue;
    const run = colliderRuns.get(o);
    if (run) {
      const resolved = resolveObstacleAppearance(o, map.appearance, artOpts);
      recordRunArt(objects, style, run, resolved, cache, resolved.fill);
      if (resolved.focalRim && !o.points?.length) {
        drawFocalRim(objects(o.x - 2, o.y - 2, o.x + o.w + 2, o.y + o.h + 2), o, resolved.focalRim);
      }
      continue;
    }
    if (o.appearance?.car) {
      const angle = 'ESWN'.indexOf(o.appearance.car) * Math.PI / 2;
      const { carForm, carEmptied, material } = o.appearance;
      const car = ART_BINDINGS[carForm ? `car.${carForm}` : 'car.body'] ?? ART_BINDINGS['car.sedan'];
      // fitPoint stretches first and rotates around the footprint centre.
      const box = o.w >= o.h ? o : { x: o.x + (o.w - o.h) / 2, y: o.y + (o.h - o.w) / 2, w: o.h, h: o.w };
      const context = carForm ? { ink, material, overrides } : { ink };
      recordPoint(cache, art.get(car.asset), car, o, context, box, null, { angle });
      const boot = carForm && ART_BINDINGS[`car.open.${carForm}`];
      if (boot && carEmptied) recordPoint(cache, art.get(boot.asset), boot, o, context, box, null, { angle });
      else if (boot && o.interaction?.kind === 'trunk') {
        openBoots.set(String(o.id), { ...fitPoint(art.get(boot.asset).art, box, { angle }), color: role => resolveArtRole(role, context) });
      }
      continue;
    }
    if (o.kind === 'concrete-barrier') {
      const barrier = ART_BINDINGS['obstacle.concrete-barrier'];
      const resolved = resolveObstacleAppearance(o, map.appearance, artOpts);
      const surface = { fill: resolved.fill, outline: resolved.outline, accent: mix(resolved.fill, resolved.outline, 0.3) };
      const vertical = o.h > o.w;
      const box = vertical ? { x: o.x + (o.w - o.h) / 2, y: o.y + (o.h - o.w) / 2, w: o.h, h: o.w } : o;
      recordPoint(cache, art.get(barrier.asset), barrier, o, { ink, surface }, box, null,
        { angle: vertical ? Math.PI / 2 : 0, cameraPen: true });
      continue;
    }
    const furniture = furnitureBinding(o);
    if (furniture) {
      const { material } = o.appearance, turn = o.turn ?? 0;
      const box = turn % 2 ? { x: o.x + (o.w - o.h) / 2, y: o.y + (o.h - o.w) / 2, w: o.h, h: o.w } : o;
      recordPoint(cache, art.get(furniture.asset), furniture, o, { ink, material, overrides }, box, null, { angle: turn * Math.PI / 2 });
      continue;
    }
    const polygon = polygons.get(o);
    if (polygon) {
      const resolved = obstacleAppearance(o, map.appearance, artOpts);
      const surface = {
        fill: resolved?.fill ?? (o.kind === 'building' ? ink.wall : o.kind === 'ruin-wall' ? ink.ruin : obstacleFill(o, ink)),
        outline: resolved?.outline ?? ink.outline,
        accent: o.kind === 'ruin-wall' ? resolved?.outline ?? ink.outline : resolved?.wallLine ?? ink.wallLine,
        focal: resolved?.focalRim?.color,
      };
      const focal = resolved?.focalRim;
      const accent = focal && !o.points?.length && !o.r ? { edge: rectSide.indexOf(focal.side), alpha: focal.alpha } : null;
      const skin = skinFor(art, polygon.binding);
      const color = role => resolveArtRole(role, { ink, surface });
      if (o.appearance?.crane) {
        const angle = 'ESWN'.indexOf(o.appearance.crane) * Math.PI / 2;
        const tracks = ART_BINDINGS['crane.tracks'], boom = ART_BINDINGS['crane.boom'];
        const key = 'boom:' + (o.id ?? covers.length);
        recordPoint(cache, art.get(tracks.asset), tracks, o, { ink }, o, null, { angle });
        const reach = recordPoint(cache, art.get(boom.asset), boom, o, { ink }, o, null, { angle, group: key });
        const group = cache.group(key, 'canopy', { x: reach.x - 1, y: reach.y - 1,
          w: reach.w + 2, h: reach.h + 2 }, priorGroups.get(key));
        covers.push(boomCover(group, reach));
      } else if (o.kind === 'low-rubble' || o.appearance?.salvage) {
        const worn = skinned.get(o);
        if (worn) {
          const tone = rubbleTone(overdraw(`rubble.${worn}`), worn, ink), contour = skin.bands.find(b => b.id === 'outline' || b.id === 'ruin-edge');
          const thickness = minimumSpan(polygon.points), paint = wallColor(skin, contour, [],
            role => resolveArtRole(role, { ink, surface: { ...surface, fill: tone } }), thickness);
          recordRubble(cache, o, polygon.points, worn, ink, overdraw, thickness, (g, width, merged) =>
            drawPolygon(g, polygon.points, { ...skin, bands: [{ ...contour, width, d: 0 }] },
              paint(width, merged, false), obstacleEdges.get(o)));
        } else {
          const faces = o.appearance?.salvage
            ? g => drawSalvageDetails(g, polygon.points, o.appearance.salvage, ink)
            : null;
          recordWall(cache, polygon.points, skin, color, obstacleEdges.get(o), null, faces);
        }
      } else if (wall(o) && tornSides(o).length) {
        // Joins are found on the plain box, and the notched end keeps the wall's own thickness for the zoom pen.
        const points = tornOutline(o, overdraw('break.end'));
        recordWall(cache, points, skin, color, tornEdges(polygon.points, points, obstacleEdges.get(o)), null, null, minimumSpan(polygon.points));
      } else if (wall(o)) recordWall(cache, polygon.points, skin, color, obstacleEdges.get(o), accent);
      else recordPolygon(objects, polygon.points, skin, color, obstacleEdges.get(o), { accent });
      continue;
    }
    const box = bounds(shapeOf(o));
    if (isFreightObstacle(o, freightRoofs)) {
      const resolved = obstacleAppearance(o, map.appearance, artOpts);
      recordFreight(cache, box, resolved?.fill ?? obstacleFill(o, ink), resolved?.outline ?? ink.outline);
      continue;
    }
    if (o.kind === 'tree' && o.r) {
      // Use the same quantised tile pen as masonry. Trunks have no wall face cutoff.
      cache.recordWall(box, Infinity, (g, width) => drawObstacle(g, o, ink, map.appearance, artOpts, width));
      continue;
    }
    drawObstacle(objects(box.x - 4, box.y - 4, box.x + box.w + 4, box.y + box.h + 4), o, ink, map.appearance, artOpts);
  }
  recordSeams(cache, masonry, map.obstacles.filter(o => o.appearance?.masonry || o.appearance?.rubble), wallFill, ink, overdraw,
    pile => { const worn = skinned.get(pile); return worn ? rubbleTone(overdraw(`rubble.${worn}`), worn, ink) : undefined; });
  // Every cover's fade group, roofs and crowns alike (15 "Covers"); `fadeCovers` steps them each frame.
  const canopyBinding = ART_BINDINGS.canopy, canopyEntry = art.get(canopyBinding.asset);
  for (const [i, o] of map.obstacles.entries()) if (o.kind === 'tree' && o.r) {
    // The trunk stays the collision and line-of-sight shape. The wider crown is a cover: drawn here,
    // and concealing what lies beneath it in the core (15 "Covers").
    const id = o.id ?? i, key = `canopy:${id}`, { radius } = crownReach(o.r);
    const crownBounds = recordPoint(cache, canopyEntry, canopyBinding, o, { ink },
      { x: o.x - radius, y: o.y - radius, w: radius * 2, h: radius * 2 }, null, { group: key });
    const group = cache.group(key, 'canopy',
      { x: crownBounds.x - 1, y: crownBounds.y - 1, w: crownBounds.w + 2, h: crownBounds.h + 2 }, priorGroups.get(key));
    covers.push(crownCover(group, o));
  }
  // Roofs on the overhead plane via the Polygon drawer (fill, eave, rim, ridges) and Point drawer (vents, signs, marks).
  // Eight world units around each group contain half the widest pen at the tile cache zoom floor.
  const roofEntry = art.get(ART_BINDINGS.roof.asset);
  const roofBaseSkin = skinFor(art, ART_BINDINGS.roof);
  const roofBaseParams = resolveParams(roofEntry, ART_BINDINGS.roof);
  const roofSkins = new Map();
  const roofSkin = (overhang, pitch) => {
    const key = `${overhang}:${pitch}`;
    if (!roofSkins.has(key)) {
      roofSkins.set(key, polygonSkinWith(roofBaseSkin, {
        ...roofBaseParams,
        'pattern.repeat': roofBaseParams['pattern.repeat'] * pitch,
        'eave.from': -overhang, 'eave.to': 0,
        'eave-fill.from': -Math.max(0, overhang - 3), 'eave-fill.to': 0,
        'rim.depth': -overhang,
      }));
    }
    return roofSkins.get(key);
  };
  const ventBinding = ART_BINDINGS['roof.vent'], ventEntry = art.get(ventBinding.asset);
  const ventParams = resolveParams(ventEntry, ventBinding), ventSize = pointSize(ventEntry, ventParams);
  const ventEvery = ventParams['spacing.every'] ?? 1;
  const showVent = id => appearanceHash(id, 'roof-vent') % ventEvery === 0;
  const recordRoofDetails = (key, resolved, box, roof = null, cells = null) => {
    let sign;
    for (const mark of resolved.roofMarks) {
      const isSign = mark.binding === 'roof.sign';
      const clip = roof ? layout => clipRoofMark(roof, cells, isSign, layout) : null;
      const drawn = recordMark(cache, art, mark, ink, key, clip);
      if (drawn && isSign) sign = mark.box;
    }
    if (!box) return;
    const clearance = 6;
    if (sign && box.x < sign.x + sign.w + clearance && box.x + box.w > sign.x - clearance
      && box.y < sign.y + sign.h + clearance && box.y + box.h > sign.y - clearance) return;
    recordPoint(cache, ventEntry, ventBinding, { x: box.x + box.w / 2, y: box.y + box.h / 2 },
      { ink, surface: { rim: resolved.roofRim, vent: resolved.roofVent } }, box, ventParams, { group: key });
  };
  const roofColorRole = resolved => role => resolveArtRole(role, {
    ink,
    surface: { fill: resolved.roofFill, eave: resolved.roofEave, rim: resolved.roofRim, ridge: resolved.roofRidge, vent: resolved.roofVent },
  });
  const pockets = pocketEdges(map);
  // Each declared roof's appearance, and whether it is its building's primary roof (the one carrying marks).
  for (const { roof, resolved, primary } of resolveDeclaredRoofs(map, artOpts)) {
    const key = `roof:${roof.id}`;
    const overhang = visualOverhang(roof);
    // The group's texture is cut to these bounds, so they hold the eave with its pen and any torn edge.
    const pad = Math.max(overhang + 8, tornRoofReach(roof, overdraw));
    const group = cache.group(key, 'roof', { x: roof.bounds.x - pad, y: roof.bounds.y - pad, w: roof.bounds.w + pad * 2, h: roof.bounds.h + pad * 2 }, priorGroups.get(key));
    recordExteriorPanes(cache, key, group, exteriorPanes.get(roof.id), overhang, ink);
    for (const d of hung.get(roof.id) ?? []) recordAwning(cache, key, group, style, d);
    roofs.set(roof.id, group);
    addRoofCover(roof.id, roofCover(group, roof.bounds,
      roofMembers.get(roof.id) || [roof], frame => frame.insideGroupIds.has(roof.groupId) || frame.insideIds.has(roof.id)));
    const ordinarySkin = roofSkin(overhang, resolved.roofPitch), role = roofColorRole(resolved);
    const freight = roof.appearance?.freightPaint;
    const skin = freight ? { ...ordinarySkin, pattern: null } : ordinarySkin;
    for (const c of roof.cells) {
      const box = cellBox(roof, c), torn = tornRoofSides(roof, c);
      recordRoofPolygon(cache, key, boxOutline(box), skin, role, roofExposure(box, roofCellBorders(roof, c, map)).map((shown, i) => torn[i] ? false : shown));
      if (torn.some(Boolean)) recordTornRoofEdge(cache, key, roof, box, torn, role, overdraw);
    }
    if (freight) cache.recordWall(roof.bounds, Infinity, (g, width, merged, detailed) => {
      if (detailed) drawFreightRoofDetails(g, roof.bounds, resolved.roofRim);
    }, key);
    if (pockets) recordPocketEdges(cache, key, group, roof, pockets, voidSkin, themeRole);
    if (primary && roof.cells.length) {
      const wantsVent = overhang > 0 && showVent(roof.buildingId || roof.id);
      if (!wantsVent && !resolved.roofMarks.length) continue;
      const cells = new Set(roof.cells.map(c => `${c.x},${c.y}`));
      const vent = wantsVent ? declaredRoofVentBox(roof, ventSize, cells) : null;
      recordRoofDetails(key, resolved, vent, roof, cells);
    }
  }
  for (const building of map.buildings || []) {
    if (coveredBuildingIds.has(building.id)) continue;
    const resolved = resolveBuildingAppearance(building, map.appearance, artOpts);
    const key = `roof:${building.id}`, borders = plainBorders.get(building);
    const reach = side => side.exposed.length ? ROOF_OVERHANG : 0;
    const left = building.x - reach(borders.w), top = building.y - reach(borders.n);
    const width = building.w + reach(borders.w) + reach(borders.e), height = building.h + reach(borders.n) + reach(borders.s);
    const group = cache.group(key, 'roof', { x: left - 8, y: top - 8, w: width + 16, h: height + 16 }, priorGroups.get(key));
    recordExteriorPanes(cache, key, group, exteriorPanes.get(building.id), ROOF_OVERHANG, ink);
    for (const d of hung.get(building.id) ?? []) recordAwning(cache, key, group, style, d);
    roofs.set(building.id, group);
    addRoofCover(building.id, roofCover(group, building,
      roofMembers.get(building.id) || [building], frame => frame.insideIds.has(building.id)));
    const exposed = roofExposure(building, borders);
    recordRoofPolygon(cache, key, boxOutline(building), roofSkin(ROOF_OVERHANG, resolved.roofPitch), roofColorRole(resolved), exposed);
    const vent = showVent(building.id) ? buildingRoofVentBox(building, ventSize) : null;
    recordRoofDetails(key, resolved, vent);
  }
  if (style.light && lighting) recordShine(cache, map.obstacles, style.light);
  for (const gap of map.gaps) {
    g = cache.record(gap.x - 30, gap.y - 10, gap.x - 15, gap.y + 10);
    g.lineStyle(2, 0xd1f4cd); g.lineBetween(gap.x - 27, gap.y - 8, gap.x - 18, gap.y); g.lineBetween(gap.x - 18, gap.y, gap.x - 27, gap.y + 8);
  }
  for (const st of map.stations) {
    g = cache.recordSign(st.x - 43, st.y - 36, st.x + 43, st.y + 36);
    g.fillStyle(TRANSIT_ART.body); g.fillRoundedRect(st.x - 41, st.y - 34, 82, 68, 11);
    g.lineStyle(3, TRANSIT_ART.edge); g.strokeRoundedRect(st.x - 36, st.y - 29, 72, 58, 7);
    g.lineStyle(3, TRANSIT_ART.edge); g.lineBetween(st.x - 12, st.y - 16, st.x - 12, st.y + 16); g.lineBetween(st.x + 12, st.y - 16, st.x + 12, st.y + 16);
    for (let y = -12; y <= 12; y += 12) g.lineBetween(st.x - 12, st.y + y, st.x + 12, st.y + y);
    label(st.x, st.y + 48, 'TRANSIT', '#9bd6e6', 10);
  }
  // The charger's pad is a Point picture on the ground (#1698 pilot; 29.4.1 "SVG art").
  for (const st of map.chargers || []) {
    const binding = ART_BINDINGS.charger;
    const entry = art.get(binding.asset);
    recordPoint(cache, entry, binding, st, { ink }, null, resolveParams(entry, binding), { sign: true });
    label(st.x, st.y + 45, 'CHARGE CELL · E', '#ffe98a', 11);
  }
  // The waiting area before a match (#236) has no exit and no entry to mark.
  for (const ex of mapExits(map)) {
    g = cache.recordSign(ex.x - 46, ex.y - 44, ex.x + 46, ex.y + 44);
    g.fillStyle(0x264f42); g.fillRoundedRect(ex.x - 44, ex.y - 42, 88, 84, 12);
    g.lineStyle(4, 0xe6f59e); g.strokeRoundedRect(ex.x - 38, ex.y - 36, 76, 72, 8);
    g.lineStyle(6, 0xe6f59e); g.lineBetween(ex.x - 12, ex.y, ex.x + 14, ex.y); g.lineBetween(ex.x + 3, ex.y - 12, ex.x + 15, ex.y); g.lineBetween(ex.x + 15, ex.y, ex.x + 3, ex.y + 12);
    label(ex.x, ex.y - 60, 'LAST EXIT', '#e6f3a1', 14);
  }
  if (map.exit) {
    label(map.entry?.x || 340, (map.entry?.y || map.height / 2) - 70, 'CONTESTANT ENTRY', '#b4d6cf', 12);
  }
  return { roofs, roofMembers, buildingsById, covers, roofCovers, openBoots };
}

/**
 * Every ground-sitting shadow (#1695 A2–A4, B2–B3; #1721; 29.4 "Drawing planes"): each building's roof extent
 * in the `roof` tier with every floor erased, then each free-standing obstacle's un-dilated silhouette in its
 * height tier (`wall` or `prop`). The tile cache merges each tier, widens and softens once, and keeps the darker
 * value across tiers so overlaps never stack. Each shadow's record box is padded by its tier's halo reach (A7).
 */
function recordGroundShadows(cache, map, ink, tiers, buildingsById, plainBorders, shadows, hung) {
  cache.shadowColor = ink.groundShadow;
  cache.shadowTiers = tiers;
  const shadowBox = (b, tier) => cache.recordShadow(b.x - 1, b.y - 1, b.x + b.w + 1, b.y + b.h + 1, tier);
  // What each building shows from outside: its declared roofs' eaves cell by cell, so a recess keeps its gap, or
  // its walls plus the plain roof's overhang. A declared roof with no cells shows the walls.
  const eaves = new Map();
  for (const roof of map.roofs || []) if (roof.buildingId) {
    const overhang = visualOverhang(roof), rects = eaves.get(roof.buildingId) ?? [];
    for (const c of roof.cells) rects.push(...roofEaveRects(cellBox(roof, c), roofCellBorders(roof, c, map), overhang));
    // An awning's shadow is part of its building's, so the two never stack.
    rects.push(...hung.get(roof.id) ?? []);
    eaves.set(roof.buildingId, rects);
  }
  const roofPad = shadowPad(tiers.roof);
  for (const building of map.buildings || []) {
    let rects = eaves.get(building.id);
    if (!rects) {
      const borders = plainBorders.get(building);
      const reach = ROOF_OVERHANG;
      rects = borders.abutsN || borders.abutsE || borders.abutsS || borders.abutsW
        ? roofEaveRects(building, borders, reach)
        : [{ x: building.x - reach, y: building.y - reach, w: building.w + 2 * reach, h: building.h + 2 * reach }];
      rects = [...rects, ...hung.get(building.id) ?? []];
    } else if (!rects.length) rects = [building];
    const shadow = buildingShadow(building, rects, roofPad);
    fillShadow(shadowBox(shadow.bounds, 'roof'), shadow, ink.groundShadow);
    shadowBox(building, SHADOW_FLOOR).fillStyle(0xffffff).fillRect(building.x, building.y, building.w, building.h);
  }
  for (const o of map.obstacles) {
    const layer = shadows.get(o);
    const tier = layer ? layer.tier : obstacleShadowTier(o);
    if (!tier) continue;
    const pad = shadowPad(tiers[tier]);
    const shadow = obstacleShadow(o, buildingsById, pad, layer?.footprint);
    if (shadow) fillShadow(shadowBox(shadow.bounds, tier), shadow, ink.groundShadow);
  }
}

// Mirror the polygon's exposed intervals and mitred corners in the ground shadow.
function roofEaveRects(box, b, overhang) {
  const { x: cx0, y: cy0 } = box;
  const cx1 = cx0 + box.w, cy1 = cy0 + box.h;
  const corners = {
    nw: b.w.exposed.some(s => s.start <= cy0 + 1e-6) && b.n.exposed.some(s => s.start <= cx0 + 1e-6),
    ne: b.e.exposed.some(s => s.start <= cy0 + 1e-6) && b.n.exposed.some(s => s.end >= cx1 - 1e-6),
    sw: b.w.exposed.some(s => s.end >= cy1 - 1e-6) && b.s.exposed.some(s => s.start <= cx0 + 1e-6),
    se: b.e.exposed.some(s => s.end >= cy1 - 1e-6) && b.s.exposed.some(s => s.end >= cx1 - 1e-6),
  };
  const rects = [box];
  for (const seg of b.w.exposed) rects.push({ x: cx0 - overhang, y: seg.start, w: overhang, h: seg.end - seg.start });
  for (const seg of b.e.exposed) rects.push({ x: cx1, y: seg.start, w: overhang, h: seg.end - seg.start });
  for (const seg of b.n.exposed) rects.push({ x: seg.start, y: cy0 - overhang, w: seg.end - seg.start, h: overhang });
  for (const seg of b.s.exposed) rects.push({ x: seg.start, y: cy1, w: seg.end - seg.start, h: overhang });
  if (corners.nw) rects.push({ x: cx0 - overhang, y: cy0 - overhang, w: overhang, h: overhang });
  if (corners.ne) rects.push({ x: cx1, y: cy0 - overhang, w: overhang, h: overhang });
  if (corners.sw) rects.push({ x: cx0 - overhang, y: cy1, w: overhang, h: overhang });
  if (corners.se) rects.push({ x: cx1, y: cy1, w: overhang, h: overhang });
  return rects;
}

function recordFreightHinge(cache, art, ink, leaf) {
  const corner = leaf.appearance.freightHinge;
  const horizontal = leaf.w > leaf.h;
  const thickness = Math.min(leaf.w, leaf.h);
  const half = thickness / 2;
  const west = corner[1] === 'W', north = corner[0] === 'N';
  const inset = leaf.appearance.freightFolded ? 0 : thickness;
  const dx = horizontal ? inset : 0;
  const dy = horizontal ? 0 : inset;
  const x = leaf.x + (west ? -dx : leaf.w + dx);
  const y = leaf.y + (north ? -dy : leaf.h + dy);
  const binding = ART_BINDINGS['freight.hinge'];
  recordPoint(cache, art.get(binding.asset), binding, { x, y }, { ink },
    { x: x - half, y: y - half, w: thickness, h: thickness }, null);
}

/** One obstacle in `ink`, styled by its appearance when it or the map carries one. */
function obstacleAppearance(o, mapAppearance, artOpts) {
  const { buildingsById } = artOpts;
  const styled = Boolean(mapAppearance || o?.appearance || (o?.buildingId && buildingsById?.get(o.buildingId)?.appearance));
  return styled ? resolveObstacleAppearance(o, mapAppearance, artOpts) : null;
}

function drawFocalRim(g, o, focalRim) {
  if (!focalRim) return;
  g.lineStyle(3, focalRim.color, focalRim.alpha);
  if (o.r) {
    const angles = { N: [Math.PI * 1.25, Math.PI * 1.75], S: [Math.PI * 0.25, Math.PI * 0.75], W: [Math.PI * 0.75, Math.PI * 1.25], E: [-Math.PI * 0.25, Math.PI * 0.25] };
    const [start, end] = angles[focalRim.side || 'N'] || angles.N;
    g.beginPath(); g.arc(o.x, o.y, o.r, start, end); g.strokePath();
    return;
  }
  if (focalRim.side === 'N') g.lineBetween(o.x + 2, o.y + 1, o.x + o.w - 2, o.y + 1);
  else if (focalRim.side === 'S') g.lineBetween(o.x + 2, o.y + o.h - 1, o.x + o.w - 2, o.y + o.h - 1);
  else if (focalRim.side === 'W') g.lineBetween(o.x + 1, o.y + 2, o.x + 1, o.y + o.h - 2);
  else if (focalRim.side === 'E') g.lineBetween(o.x + o.w - 1, o.y + 2, o.x + o.w - 1, o.y + o.h - 2);
}

export function drawObstacle(g, o, ink, mapAppearance, artOpts, pen = 3) {
  if (obstaclePolygonBinding(o)) throw new Error('Draw polygon obstacles with the Polygon drawer');
  const resolved = obstacleAppearance(o, mapAppearance, artOpts);
  if (o.kind === 'window') {
    // The revealed wall retains one quiet, continuous pane. Its street reflection lives with the roof.
    const fill = mix(resolved ? resolved.fill : ink.glass, ink.background, 0.7);
    g.fillStyle(fill); g.fillRect(o.x, o.y, o.w, o.h);
    return;
  }
  if (o.r) {
    if (o.kind === 'tree') {
      const trunkFill = resolved ? resolved.fill : ink.trunk;
      const trunkTop = resolved ? (resolved.trunkTop ?? mix(trunkFill, 0xffffff, 0.25)) : ink.trunkTop;
      g.fillStyle(mix(trunkFill, 0x29333d, 0.55)); g.fillCircle(o.x, o.y, o.r);
      g.fillStyle(trunkFill); g.fillCircle(o.x, o.y, Math.max(0, o.r - pen));
      g.fillStyle(trunkTop); g.fillCircle(o.x - o.r * 0.18, o.y - o.r * 0.2, o.r * 0.54);
      drawFocalRim(g, o, resolved?.focalRim);
    } else {
      const rockFill = resolved ? resolved.fill : ink.rock;
      g.fillStyle(rockFill); g.fillCircle(o.x, o.y, o.r);
      g.fillStyle(ink.rockMid); g.fillCircle(o.x - 3, o.y - 4, o.r - 5);
      g.fillStyle(ink.rockTop); g.fillEllipse(o.x - 8, o.y - 9, o.r * 0.9, o.r * 0.65);
    }
    return;
  }
  const fill = resolved ? resolved.fill : obstacleFill(o, ink);
  const outlineColor = resolved ? resolved.outline : ink.outline;
  g.fillStyle(outlineColor); g.fillRoundedRect(o.x - 2, o.y - 2, o.w + 4, o.h + 4, 6);
  g.fillStyle(fill); g.fillRoundedRect(o.x + 1, o.y + 1, o.w - 2, o.h - 2, 4);
  g.lineStyle(3, 0xffffff, 0.22); g.lineBetween(o.x + 7, o.y + 7, o.x + o.w - 7, o.y + 7);
  g.lineStyle(2, ink.crateLine, 0.3);
  for (let x = o.x + 13; x < o.x + o.w - 5; x += 16) g.lineBetween(x, o.y + 11, x, o.y + o.h - 7);
  drawFocalRim(g, o, resolved?.focalRim);
}
