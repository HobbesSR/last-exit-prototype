import { insideMap, playableAreaRects, voidBoxes, voidEdges } from '/shared/playable-area.ts';
import { roofGroups, roofOverhang, roofCellBorders, ROOF_OVERHANG } from '/shared/view.ts';
import { mapExits } from '/shared/map/world.ts';
import { shapeOf, outline, bounds } from '/shared/shape.ts';
import { mix, groundShadowAlpha } from './palette.js';
import { resolveBuildingAppearance, resolveDeclaredRoofs, resolveObstacleAppearance, resolveGroundAppearance, recordAppearanceOps } from './appearance.js';
import { SHADOW_PASSES } from './tile-cache.js';
import { buildingShadow, obstacleShadow, fillShadow } from './ground-shadow.js';
import { ART_BINDINGS, runAccent, runBinding } from './art-catalog.js';
import { recordPoint } from './point-drawer.js';
import { readPolygonSkin, drawPolygon, polygonBounds, recordPolygonEdge } from './polygon-drawer.js';
import { polygonExposure } from './polygon-exposure.js';
import { claimRunColliders, defaultRunTheme, obstacleRun } from '../shared/run-geometry.ts';
import { readRunSkin, missingRunPieces, recordRun } from './run-drawer.js';
import { resolveParams, polygonSkinWith } from './art-params.js';
import { resolveArtRole } from './appearance.js';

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

const obstacleFill = (o, ink) => ink.crates[o.color || 0];
const boxOutline = box => outline({ ...box, kind: 'rect' });
const skinFor = (art, binding) => polygonSkinFor(art.get(binding.asset), binding);
const groundSkin = (art, id) => skinFor(art, ART_BINDINGS[id]);
const wall = o => o.kind === 'building' || o.kind === 'ruin-wall';
const wallBinding = o => ART_BINDINGS[o.kind === 'building' ? 'wall.building' : 'wall.ruin'];
const obstaclePolygonBinding = o => wall(o) ? wallBinding(o) : o.points?.length ? ART_BINDINGS['polygon.plain'] : null;
const rectSide = ['N', 'E', 'S', 'W'];

function recordPolygon(record, points, skin, color, exposed, options) {
  const b = polygonBounds(points, skin, options);
  drawPolygon(record(b.x - 1, b.y - 1, b.x + b.w + 1, b.y + b.h + 1), points, skin, color, exposed, options);
}

const reportedPieces = new WeakMap();

function recordRunArt(record, art, { outline, binding, thickness, kind = outline.runKind }, ink, resolved, materialFallback) {
  const entry = art.get(binding.asset), skin = skinOf(entry, readRunSkin);
  let reported = reportedPieces.get(skin);
  if (!reported) reportedPieces.set(skin, reported = new Set());
  for (const name of missingRunPieces(outline, skin)) if (!reported.has(name)) {
    reported.add(name);
    console.warn(`${skin.file}: missing Run piece "${name}"; drawing the default stretch or gap.`);
  }
  const surface = resolved && { fill: resolved.fill, outline: resolved.outline, accent: resolved[runAccent(kind)] };
  const role = name => resolveArtRole(name, { ink, material: outline.material, materialFallback, surface });
  recordRun({ record }, outline, skin, role, thickness, resolveParams(entry, binding));
}

/**
 * Record the map's static drawings into `cache` in `ink` and the art options, with `art` the compiled catalog
 * (`compileCatalog`), and its labels through
 * `label(x, y, text, color, size)`. `priorGroups` carries roof and canopy fades over a restyle; a new
 * map starts them afresh. Returns the roof groups the frame fades and what it reads to fade them.
 */
export function recordStatic(cache, map, { ink, palette, lighting, wear, art }, priorGroups, label) {
  const buildingsById = new Map((map.buildings || []).map(b => [b.id, b])), artOpts = { palette, lighting, wear, buildingsById, art }; let g;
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
    if (resolved.floorMarks.length) recordAppearanceOps(ground(x, y, x + w, y + h), resolved.floorMarks);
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
    const b = item.bounds;
    recordAppearanceOps(cache.recordGround(b.x, b.y, b.x + b.w, b.y + b.h), item.ops);
  }
  // Door and window markings lie on the ground too, reaching past the roof's overhang (56.2).
  for (const d of map.decals || []) drawDecal(cache.recordGround(d.x - 2, d.y - 2, d.x + d.w + 2, d.y + d.h + 2), d);
  const roofMembers = roofGroups(map);
  // Authored runs replace their own collider art. Colliders still cast separately about their own centres.
  const runs = [], shadows = new Map(), runDrawn = new Set(), colliderRuns = new Map();
  for (const outline of map.appearance?.outlines ?? []) if (!outline.closed) {
    const binding = runBinding(outline.runKind, outline.theme);
    const { claimed, thickness } = claimRunColliders(outline, map.obstacles);
    for (const o of claimed) {
      runDrawn.add(o);
      shadows.set(o, { scale: binding.shadow.scale, footprint: true });
    }
    runs.push({ outline, binding, thickness, sample: [...claimed][0] });
  }
  const polygons = new Map();
  const joined = [];
  for (const o of map.obstacles) {
    if (runDrawn.has(o)) continue;
    const run = obstacleRun(o);
    if (run) {
      const binding = runBinding(run.kind, o.appearance?.theme ?? defaultRunTheme(o.kind, run.kind));
      colliderRuns.set(o, { ...run, binding });
      shadows.set(o, { scale: binding.shadow.scale, footprint: true });
      continue;
    }
    const binding = obstaclePolygonBinding(o);
    if (binding) {
      const polygon = { key: o, points: outline(shapeOf(o)), binding };
      polygons.set(o, polygon);
      shadows.set(o, binding.shadow);
      joined.push(polygon);
    } else if (o.kind === 'window') joined.push({ key: o, points: outline(shapeOf(o)) });
  }
  const obstacleEdges = polygonExposure(joined);
  recordGroundShadows(cache, map, ink, groundShadowAlpha(palette), buildingsById, roofMembers, shadows);
  for (const run of runs) {
    const { binding, sample } = run;
    const resolved = sample && resolveObstacleAppearance(sample, map.appearance, artOpts);
    recordRunArt(binding.plane === 'ground' ? ground : objects, art, run, ink, resolved);
  }
  for (const o of map.obstacles) {
    if (runDrawn.has(o)) continue;
    const run = colliderRuns.get(o);
    if (run) {
      const resolved = resolveObstacleAppearance(o, map.appearance, artOpts);
      recordRunArt(objects, art, run, ink, resolved, resolved.fill);
      if (resolved.focalRim && !o.points?.length) {
        drawFocalRim(objects(o.x - 2, o.y - 2, o.x + o.w + 2, o.y + o.h + 2), o, resolved.focalRim);
      }
      continue;
    }
    const polygon = polygons.get(o);
    if (polygon) {
      const resolved = obstacleAppearance(o, map.appearance, artOpts);
      const surface = {
        fill: resolved?.fill ?? (o.kind === 'building' ? ink.wall : o.kind === 'ruin-wall' ? ink.ruin : obstacleFill(o, ink)),
        outline: resolved?.outline ?? ink.outline,
        accent: o.kind === 'ruin-wall' ? resolved?.ruinEdge ?? ink.ruinEdge : resolved?.wallLine ?? ink.wallLine,
        focal: resolved?.focalRim?.color,
      };
      const focal = resolved?.focalRim;
      const accent = focal && !o.points?.length && !o.r ? { edge: rectSide.indexOf(focal.side), alpha: focal.alpha } : null;
      recordPolygon(objects, polygon.points, skinFor(art, polygon.binding), role => resolveArtRole(role, { ink, surface }),
        obstacleEdges.get(o), { accent });
      continue;
    }
    const box = bounds(shapeOf(o));
    drawObstacle(objects(box.x - 4, box.y - 4, box.x + box.w + 4, box.y + box.h + 4), o, ink, map.appearance, artOpts);
  }
  const crownPad = map.obstacles.reduce((pad, o) => o.kind === 'tree' && o.r ? Math.max(pad, o.r * 1.9 + 8) : pad, 8);
  cache.group('canopy', 'canopy', { x: -crownPad, y: -crownPad, w: map.width + crownPad * 2, h: map.height + crownPad * 2 }, priorGroups.get('canopy'));
  for (const o of map.obstacles) if (o.kind === 'tree' && o.r) {
    // The simulation still sees the original trunk circle. The wider crown is presentation only.
    const radius = o.r * 1.9, crown = cache.record(o.x - radius - 8, o.y - radius - 8, o.x + radius + 8, o.y + radius + 8, 'canopy');
    crown.fillStyle(ink.canopy[0], 0.5); crown.fillCircle(o.x + 3, o.y + 5, radius);
    crown.fillStyle(ink.canopy[1], 0.42); crown.fillCircle(o.x - 3, o.y - 3, radius * 0.86);
    crown.fillStyle(ink.canopy[2], 0.25); crown.fillEllipse(o.x - radius * 0.35, o.y - radius * 0.4, radius * 0.9, radius * 0.65);
  }
  // Buildings a declared roof covers; the frame's fade step skips them as well.
  const coveredBuildingIds = new Set(map.roofs?.map(r => r.buildingId).filter(Boolean));
  // Each declared roof's appearance, and whether it is its building's primary roof (the one carrying marks).
  for (const { roof, resolved, primary } of resolveDeclaredRoofs(map, artOpts)) {
    const key = `roof:${roof.id}`;
    const overhang = roof.overhang ?? ROOF_OVERHANG;
    const left = roof.bounds.x - overhang, top = roof.bounds.y - overhang;
    const width = roof.bounds.w + overhang * 2, height = roof.bounds.h + overhang * 2;
    roofs.set(roof.id, cache.group(key, 'roof', { x: left, y: top, w: width, h: height }, priorGroups.get(key)));
    drawDeclaredRoof(cache.record(left - 2, top - 2, left + width + 2, top + height + 2, key), roof, resolved, overhang, primary, map);
  }
  for (const building of map.buildings || []) {
    if (coveredBuildingIds.has(building.id)) continue;
    const resolved = resolveBuildingAppearance(building, map.appearance, artOpts);
    const key = `roof:${building.id}`, o = roofOverhang(building, roofMembers.get(building.id) || [building]);
    // The roof overhangs its walls, except along an edge it shares with another room of its group.
    const left = building.x - o.w, top = building.y - o.n, width = building.w + o.w + o.e, height = building.h + o.n + o.s;
    roofs.set(building.id, cache.group(key, 'roof', { x: left, y: top, w: width, h: height }, priorGroups.get(key)));
    const roof = cache.record(left - 2, top - 2, left + width + 2, top + height + 2, key);
    roof.fillStyle(resolved.roofEave); roof.fillRoundedRect(left + 2, top + 2, width - 4, height - 4, 5);
    roof.lineStyle(4, resolved.roofRim); roof.strokeRoundedRect(left + 4, top + 4, width - 8, height - 8, 4);
    roof.fillStyle(resolved.roofFill); roof.fillRect(left + 19, top + 14, width - 38, height - 28);
    if (resolved.roofMarks.length) recordAppearanceOps(roof, resolved.roofMarks);
    roof.lineStyle(2, resolved.roofRidge); for (let y = top + 24; y < top + height - 14; y += 24) roof.lineBetween(left + 19, y, left + width - 19, y);
    roof.fillStyle(resolved.roofVent); roof.fillRect(building.x + 70, building.y + 70, 60, 40);
  }
  for (const gap of map.gaps) {
    g = cache.record(gap.x - 30, gap.y - 10, gap.x - 15, gap.y + 10);
    g.lineStyle(2, 0xd1f4cd); g.lineBetween(gap.x - 27, gap.y - 8, gap.x - 18, gap.y); g.lineBetween(gap.x - 18, gap.y, gap.x - 27, gap.y + 8);
  }
  for (const st of map.stations) {
    g = cache.record(st.x - 43, st.y - 36, st.x + 43, st.y + 36);
    g.fillStyle(0x274c57); g.fillRoundedRect(st.x - 41, st.y - 34, 82, 68, 11);
    g.lineStyle(3, 0x9bd6e6); g.strokeRoundedRect(st.x - 36, st.y - 29, 72, 58, 7);
    g.lineStyle(3, 0x9bd6e6); g.lineBetween(st.x - 12, st.y - 16, st.x - 12, st.y + 16); g.lineBetween(st.x + 12, st.y - 16, st.x + 12, st.y + 16);
    for (let y = -12; y <= 12; y += 12) g.lineBetween(st.x - 12, st.y + y, st.x + 12, st.y + y);
    label(st.x, st.y + 48, 'TRANSIT', '#24483e', 10);
  }
  // The charger's pad is a Point picture on the ground (#1698 pilot; 29.4.1 "SVG art").
  for (const st of map.chargers || []) {
    const binding = ART_BINDINGS.charger;
    const entry = art.get(binding.asset);
    recordPoint(cache, entry, binding, st, { ink }, null, resolveParams(entry, binding));
    label(st.x, st.y + 45, 'CHARGE CELL · E', '#ffe98a', 11);
  }
  // The waiting area before a match (#236) has no exit and no entry to mark.
  for (const ex of mapExits(map)) {
    g = cache.record(ex.x - 46, ex.y - 44, ex.x + 46, ex.y + 44);
    g.fillStyle(0x264f42); g.fillRoundedRect(ex.x - 44, ex.y - 42, 88, 84, 12);
    g.lineStyle(4, 0xe6f59e); g.strokeRoundedRect(ex.x - 38, ex.y - 36, 76, 72, 8);
    g.lineStyle(6, 0xe6f59e); g.lineBetween(ex.x - 12, ex.y, ex.x + 14, ex.y); g.lineBetween(ex.x + 3, ex.y - 12, ex.x + 15, ex.y); g.lineBetween(ex.x + 15, ex.y, ex.x + 3, ex.y + 12);
    label(ex.x, ex.y - 60, 'LAST EXIT', '#e6f3a1', 14);
  }
  if (map.exit) {
    label(map.entry?.x || 340, (map.entry?.y || map.height / 2) - 70, 'CONTESTANT ENTRY', '#b4d6cf', 12);
  }
  return { roofs, roofMembers, coveredBuildingIds, buildingsById };
}

/**
 * Every ground-sitting shadow (#1695 A2–A4, B3; 29.4 "Drawing planes"): each building's footprint, with every
 * floor erased from it so no building shadows a floor, then each free-standing obstacle's silhouette. The
 * tile cache draws them opaque and applies the palette's shadow alpha once per tile, so overlaps don't stack.
 * Each shadow's record box is its own scaled bound, so a tile it reaches draws it (A7).
 */
function recordGroundShadows(cache, map, ink, alpha, buildingsById, roofMembers, shadows) {
  cache.shadowAlpha = alpha;
  const shadowBox = (b, pass) => cache.recordShadow(b.x - 1, b.y - 1, b.x + b.w + 1, b.y + b.h + 1, pass);
  // What each building shows from outside: its declared roofs' eaves cell by cell, so a recess keeps its gap, or
  // its walls plus the plain roof's overhang. A declared roof with no cells shows the walls.
  const eaves = new Map();
  for (const roof of map.roofs || []) if (roof.buildingId) {
    const overhang = roof.overhang ?? ROOF_OVERHANG, rects = eaves.get(roof.buildingId) ?? [];
    for (const c of roof.cells) rects.push(...roofCellEave(roof, c, roofCellBorders(roof, c, map), overhang).rects);
    eaves.set(roof.buildingId, rects);
  }
  for (const building of map.buildings || []) {
    let rects = eaves.get(building.id);
    if (!rects) {
      const o = roofOverhang(building, roofMembers.get(building.id) || [building]);
      rects = [{ x: building.x - o.w, y: building.y - o.n, w: building.w + o.w + o.e, h: building.h + o.n + o.s }];
    } else if (!rects.length) rects = [building];
    const shadow = buildingShadow(building, rects);
    fillShadow(shadowBox(shadow.bounds, SHADOW_PASSES.footprint), shadow, ink.groundShadow);
    shadowBox(building, SHADOW_PASSES.floor).fillStyle(0xffffff).fillRect(building.x, building.y, building.w, building.h);
  }
  for (const o of map.obstacles) {
    const layer = shadows.get(o);
    const shadow = obstacleShadow(o, buildingsById, layer?.scale, layer?.footprint);
    if (shadow) fillShadow(shadowBox(shadow.bounds, SHADOW_PASSES.object), shadow, ink.groundShadow);
  }
}

/**
 * One declared roof cell's eave silhouette: the cell, the overhang along each exposed edge `b`
 * (`roofCellBorders`) and the corners two exposed edges meet at. The roof drawer fills it, and the
 * building's ground shadow is cast from it.
 */
function roofCellEave(roof, c, b, overhang) {
  const cx0 = roof.origin.x + c.x * roof.cellSize, cy0 = roof.origin.y + c.y * roof.cellSize;
  const cx1 = cx0 + roof.cellSize, cy1 = cy0 + roof.cellSize;
  const corners = {
    nw: b.w.exposed.some(s => s.start <= cy0 + 1) && b.n.exposed.some(s => s.start <= cx0 + 1),
    ne: b.e.exposed.some(s => s.start <= cy0 + 1) && b.n.exposed.some(s => s.end >= cx1 - 1),
    sw: b.w.exposed.some(s => s.end >= cy1 - 1) && b.s.exposed.some(s => s.start <= cx0 + 1),
    se: b.e.exposed.some(s => s.end >= cy1 - 1) && b.s.exposed.some(s => s.end >= cx1 - 1),
  };
  const rects = [{ x: cx0, y: cy0, w: roof.cellSize, h: roof.cellSize }];
  for (const seg of b.w.exposed) rects.push({ x: cx0 - overhang, y: seg.start, w: overhang, h: seg.end - seg.start });
  for (const seg of b.e.exposed) rects.push({ x: cx1, y: seg.start, w: overhang, h: seg.end - seg.start });
  for (const seg of b.n.exposed) rects.push({ x: seg.start, y: cy0 - overhang, w: seg.end - seg.start, h: overhang });
  for (const seg of b.s.exposed) rects.push({ x: seg.start, y: cy1, w: seg.end - seg.start, h: overhang });
  if (corners.nw) rects.push({ x: cx0 - overhang, y: cy0 - overhang, w: overhang, h: overhang });
  if (corners.ne) rects.push({ x: cx1, y: cy0 - overhang, w: overhang, h: overhang });
  if (corners.sw) rects.push({ x: cx0 - overhang, y: cy1, w: overhang, h: overhang });
  if (corners.se) rects.push({ x: cx1, y: cy1, w: overhang, h: overhang });
  return { rects, corners };
}

/** A declared roof (`map.roofs`): its cells, the overhang along exposed edges, rims, marks and ridges. */
function drawDeclaredRoof(g, roof, resolved, overhang, primary, map) {
  for (const c of roof.cells) {
    const cx0 = roof.origin.x + c.x * roof.cellSize;
    const cy0 = roof.origin.y + c.y * roof.cellSize;
    const cx1 = cx0 + roof.cellSize;
    const cy1 = cy0 + roof.cellSize;

    const b = roofCellBorders(roof, c, map);
    const eave = roofCellEave(roof, c, b, overhang);
    const { nw: nwCorner, ne: neCorner, sw: swCorner, se: seCorner } = eave.corners;

    g.fillStyle(resolved.roofEave);
    for (const r of eave.rects) g.fillRect(r.x, r.y, r.w, r.h);

    g.fillStyle(resolved.roofFill);
    g.fillRect(cx0, cy0, roof.cellSize, roof.cellSize);
    const inExt = Math.max(0, overhang - 4);
    for (const seg of b.w.exposed) g.fillRect(cx0 - inExt, seg.start, inExt, seg.end - seg.start);
    for (const seg of b.e.exposed) g.fillRect(cx1, seg.start, inExt, seg.end - seg.start);
    for (const seg of b.n.exposed) g.fillRect(seg.start, cy0 - inExt, seg.end - seg.start, inExt);
    for (const seg of b.s.exposed) g.fillRect(seg.start, cy1, seg.end - seg.start, inExt);
    if (nwCorner) g.fillRect(cx0 - inExt, cy0 - inExt, inExt, inExt);
    if (neCorner) g.fillRect(cx1, cy0 - inExt, inExt, inExt);
    if (swCorner) g.fillRect(cx0 - inExt, cy1, inExt, inExt);
    if (seCorner) g.fillRect(cx1, cy1, inExt, inExt);

    g.lineStyle(4, resolved.roofRim);
    for (const seg of b.w.exposed) {
      const y0 = seg.start - (seg.start <= cy0 + 1 && nwCorner ? overhang : 0);
      const y1 = seg.end + (seg.end >= cy1 - 1 && swCorner ? overhang : 0);
      g.lineBetween(cx0 - overhang, y0, cx0 - overhang, y1);
      if (seg.start > cy0 + 1) g.lineBetween(cx0 - overhang, seg.start, cx0, seg.start);
      if (seg.end < cy1 - 1) g.lineBetween(cx0 - overhang, seg.end, cx0, seg.end);
    }
    for (const seg of b.e.exposed) {
      const y0 = seg.start - (seg.start <= cy0 + 1 && neCorner ? overhang : 0);
      const y1 = seg.end + (seg.end >= cy1 - 1 && seCorner ? overhang : 0);
      g.lineBetween(cx1 + overhang, y0, cx1 + overhang, y1);
      if (seg.start > cy0 + 1) g.lineBetween(cx1, seg.start, cx1 + overhang, seg.start);
      if (seg.end < cy1 - 1) g.lineBetween(cx1, seg.end, cx1 + overhang, seg.end);
    }
    for (const seg of b.n.exposed) {
      const x0 = seg.start - (seg.start <= cx0 + 1 && nwCorner ? overhang : 0);
      const x1 = seg.end + (seg.end >= cx1 - 1 && neCorner ? overhang : 0);
      g.lineBetween(x0, cy0 - overhang, x1, cy0 - overhang);
      if (seg.start > cx0 + 1) g.lineBetween(seg.start, cy0 - overhang, seg.start, cy0);
      if (seg.end < cx1 - 1) g.lineBetween(seg.end, cy0 - overhang, seg.end, cy0);
    }
    for (const seg of b.s.exposed) {
      const x0 = seg.start - (seg.start <= cx0 + 1 && swCorner ? overhang : 0);
      const x1 = seg.end + (seg.end >= cx1 - 1 && seCorner ? overhang : 0);
      g.lineBetween(x0, cy1 + overhang, x1, cy1 + overhang);
      if (seg.start > cx0 + 1) g.lineBetween(seg.start, cy1, seg.start, cy1 + overhang);
      if (seg.end < cx1 - 1) g.lineBetween(seg.end, cy1, seg.end, cy1 + overhang);
    }
  }
  if (resolved.roofMarks.length && primary) recordAppearanceOps(g, resolved.roofMarks);

  g.lineStyle(2, resolved.roofRidge);
  for (let ry = roof.bounds.y + 12; ry < roof.bounds.y + roof.bounds.h - 10; ry += 24) {
    for (const c of roof.cells) {
      const cy0 = roof.origin.y + c.y * roof.cellSize;
      if (ry >= cy0 && ry < cy0 + roof.cellSize) {
        const cx0 = roof.origin.x + c.x * roof.cellSize;
        g.lineBetween(cx0 + 4, ry, cx0 + roof.cellSize - 4, ry);
      }
    }
  }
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

export function drawObstacle(g, o, ink, mapAppearance, artOpts) {
  if (obstaclePolygonBinding(o)) throw new Error('Draw polygon obstacles with the Polygon drawer');
  const resolved = obstacleAppearance(o, mapAppearance, artOpts);
  if (o.kind === 'window') {
    const fill = resolved ? resolved.fill : ink.glass;
    const edge = resolved ? resolved.outline : ink.glassEdge;
    g.fillStyle(fill, 0.65); g.fillRect(o.x, o.y, o.w, o.h);
    g.lineStyle(2, edge); g.strokeRect(o.x, o.y, o.w, o.h);
    // Specular graphic reflection highlights (11.1 §6, 29.4)
    const alongX = o.w >= o.h;
    g.lineStyle(2, 0xffffff, 0.28);
    if (alongX && o.w >= 16) {
      const sx = o.x + Math.round(o.w * 0.22);
      g.lineBetween(sx - 4, o.y + o.h - 2, sx + 4, o.y + 2);
      g.lineBetween(sx + 2, o.y + o.h - 2, sx + 10, o.y + 2);
    } else if (!alongX && o.h >= 16) {
      const sy = o.y + Math.round(o.h * 0.22);
      g.lineBetween(o.x + 2, sy + 4, o.x + o.w - 2, sy - 4);
      g.lineBetween(o.x + 2, sy + 10, o.x + o.w - 2, sy + 2);
    }
    return;
  }
  if (o.r) {
    if (o.kind === 'tree') {
      const trunkFill = resolved ? resolved.fill : ink.trunk;
      const trunkTop = resolved ? (resolved.trunkTop ?? mix(trunkFill, 0xffffff, 0.25)) : ink.trunkTop;
      g.fillStyle(trunkFill); g.fillCircle(o.x, o.y, o.r);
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

/** A door or window marking on the ground outside a building wall. */
function drawDecal(g, d) {
  // Drawn in the decal's own frame: `u` runs along its wall, `v` away from the building.
  const along = d.side === 'N' || d.side === 'S', length = along ? d.w : d.h, depth = along ? d.h : d.w;
  const at = (u, v) => d.side === 'S' ? { x: d.x + u, y: d.y + v } : d.side === 'N' ? { x: d.x + u, y: d.y + d.h - v }
    : d.side === 'E' ? { x: d.x + v, y: d.y + u } : { x: d.x + d.w - v, y: d.y + u };
  const quad = (u0, v0, u1, v1) => [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
  // A window lets light out onto the ground; it is fainter than a door's step in every theme.
  if (d.marks === 'window') {
    const tint = { hut: 0x9c8a62, depot: 0xc9d1d4, compound: 0x9a958a }[d.theme] ?? 0xb7bdb4;
    g.fillStyle(tint, 0.22); g.fillPoints(quad(0, 0, length, depth), true);
    g.fillStyle(tint, 0.2); g.fillPoints(quad(length * 0.15, 0, length * 0.85, depth * 0.7), true);
    return;
  }
  if (d.theme === 'hut') {
    // A worn dirt path, widening as it leaves the door.
    g.fillStyle(0x6b5a44, 0.6); g.fillPoints([at(3, 0), at(length - 3, 0), at(length, depth), at(0, depth)], true);
    g.fillStyle(0x87724f, 0.35); g.fillPoints([at(length * 0.3, 0), at(length * 0.7, 0), at(length * 0.75, depth - 3), at(length * 0.25, depth - 3)], true);
  } else if (d.theme === 'depot') {
    // Hazard stripes: dark bands slanting across a yellow ground, cut to the decal.
    g.fillStyle(0xe6b357, 0.7); g.fillPoints(quad(0, 0, length, depth), true);
    g.fillStyle(0x2b2a26, 0.75);
    const slant = depth * 0.6, band = 6;
    for (let u = -slant; u < length; u += band * 2) {
      const clip = x => Math.max(0, Math.min(length, x));
      g.fillPoints([at(clip(u), 0), at(clip(u + band), 0), at(clip(u + band + slant), depth), at(clip(u + slant), depth)], true);
    }
  } else if (d.theme === 'compound') {
    // A stone step with a darker lip at its outer edge.
    g.fillStyle(0x8d8a80, 0.85); g.fillPoints(quad(0, 0, length, depth), true);
    g.fillStyle(0x4e4b45, 0.85); g.fillPoints(quad(0, depth - 3, length, depth), true);
    g.fillStyle(0xbfbab0, 0.35); g.fillPoints(quad(2, 2, length - 2, 4), true);
  } else {
    g.fillStyle(0xa3a89e, 0.38); g.fillPoints(quad(0, 0, length, depth), true);
  }
}
