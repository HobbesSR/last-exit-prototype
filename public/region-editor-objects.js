import { SCALE } from '../shared/config/scale.ts';
import { circle, rect } from '../shared/shape.ts';
import { containerFootprint } from '../map/kernel/contract.ts';

/**
 * Picker metadata for registered placeables: grouping family and filter tags.
 * Dimensions and size tier are derived from each placeable's first example demand.
 */
export const PLACEABLE_CATALOG_META = Object.freeze({
  warehouse: { family: 'Building', tags: ['roofed', 'doors', 'depot', 'plant'] },
  house: { family: 'Building', tags: ['roofed', 'doors', 'hut'] },
  'compound-ring': { family: 'Building', tags: ['roofed', 'doors', 'compound'] },
  'landmark-site': { family: 'Building', tags: ['roofed', 'doors', 'landmark'] },
  'market-stall': { family: 'Building', tags: ['roofed', 'cover', 'market'] },
  'hall-pillar': { family: 'Building', tags: ['pillar', 'hall'] },
  'cover-piece': { family: 'Cover', tags: ['cover', 'crate', 'barrier', 'depot'] },
  'container-row': { label: 'industrial crate row', family: 'Cover', tags: ['cover', 'line', 'crate', 'industrial', 'depot'] },
  'open-freight': { family: 'Industrial', tags: ['shipping', 'open', 'container', 'depot', 'shipyard'] },
  'shipping-container': { family: 'Industrial', tags: ['freight', 'sealed', 'container', 'depot', 'shipyard'] },
  'derelict-car': { family: 'Cover', tags: ['vehicle', 'car', 'parking', 'trunk'] },
  'scrap-crane': { family: 'Industrial', tags: ['junkyard', 'scrap', 'magnet', 'boom', 'machine'] },
  salvage: { family: 'Cover', tags: ['junkyard', 'refuse', 'scrap', 'heap', 'bank', 'appliance'] },
  'rubble-debris': { family: 'Cover', tags: ['cover', 'ruins', 'squeeze'] },
  'fallen-slab': { family: 'Cover', tags: ['cover', 'ruins', 'slab'] },
  'park-tree': { family: 'Park', tags: ['park', 'cover', 'soft-cover'] },
  'plant-machine': { family: 'Industrial', tags: ['plant', 'machine'] },
  'yard-stock': { family: 'Industrial', tags: ['depot', 'plant', 'laydown', 'pallet', 'pipe', 'reel', 'forklift'] },
  furniture: { family: 'Cover', tags: ['compound', 'indoor', 'bed', 'lockers', 'desk', 'table', 'shelves'] },
  'works-machine': { family: 'Industrial', tags: ['plant', 'machine'] },
  'explosive-barrel': { family: 'Hazard', tags: ['hazard', 'explosive', 'barrel', 'prop'] },
});

export function placeableSizeCategory(w, h) {
  const area = w * h;
  if (area <= 4 && Math.max(w, h) <= 2) return 'small';
  if (area > 16) return 'large';
  return 'medium';
}

/** Placeable ids an author picks from: every registered one its descriptor doesn't hide (`picker: false`, 20.8). */
export const pickableIds = placeables => Object.keys(placeables).filter(id => placeables[id].picker !== false).sort();

/** Build picker catalog entries for every pickable placeable using its default example footprint. */
export function placeableCatalog(placeables, buildPlaceableFn, cellSize = SCALE.worldUnitsPerCell) {
  return pickableIds(placeables).map(id => {
    const placeable = placeables[id];
    const meta = PLACEABLE_CATALOG_META[id] ?? { family: 'General', tags: [] };
    let body = null;
    try {
      const built = buildPlaceableFn(id, placeable.examples[0], cellSize);
      if (built && !('refused' in built)) body = built.demand.body;
    } catch { /* An invalid example leaves just this footprint unavailable. */ }
    return {
      id,
      label: meta.label ?? id.replaceAll('-', ' '),
      summary: placeable.summary,
      family: meta.family,
      tags: [...meta.tags],
      width: body?.w ?? null,
      height: body?.h ?? null,
      sizeCategory: body ? placeableSizeCategory(body.w, body.h) : null,
      rotatable: Boolean(placeable.rotate),
    };
  });
}

/** Filter placeable catalog entries by family, tag, size tier, and free-text search. */
export function filterPlaceableCatalog(entries, { family = '', tag = '', size = '', search = '' } = {}) {
  const query = search.trim().toLowerCase();
  return entries.filter(entry => {
    if (family && entry.family !== family) return false;
    if (tag && !entry.tags.includes(tag)) return false;
    if (size && entry.sizeCategory !== size) return false;
    if (query) {
      const haystack = `${entry.id} ${entry.label} ${entry.summary} ${entry.family} ${entry.tags.join(' ')}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

// shared/simulation/body-templates.ts accepts loot radii through 16 world units.
// A naked site reserves that largest supported body footprint in the editor.
export const MAX_NAKED_LOOT_RADIUS = 16;

/** Return the geometry reserved by a loot site for editor drawing and hit testing: a container's turned footprint. */
export function lootFootprint(site) {
  const footprint = site.kind && containerFootprint(site.kind, site.turn);
  return footprint
    ? rect(site.x - footprint.hx, site.y - footprint.hy, footprint.hx * 2, footprint.hy * 2)
    : circle(site.x, site.y, MAX_NAKED_LOOT_RADIUS);
}

/** Rotate a RegionElement clockwise around its footprint center.
 * Geometry records are copied and updated. Unchanged opaque metadata may retain its reference.
 * Returns null when the record contains geometry fields this helper cannot safely rotate.
 */
export function rotateRegionElement(element, quarterTurns = 1, cellSize = SCALE.worldUnitsPerCell) {
  if (!element?.template || !Array.isArray(element.template.parts) || !Number.isFinite(element.template.w)
    || !Number.isFinite(element.template.h)) return null;
  const turns = ((Math.trunc(quarterTurns) % 4) + 4) % 4;
  if (!Number.isFinite(quarterTurns)) return null;
  if (!turns) return { ...element, template: { ...element.template, parts: element.template.parts.map(part => ({ ...part })) } };

  const source = element.template;
  const w = source.w, h = source.h;
  const point = (x, y) => {
    if (turns === 1) return { x: h - y, y: x };
    if (turns === 2) return { x: w - x, y: h - y };
    return { x: y, y: w - x };
  };
  const vector = (x, y) => turns === 1 ? { x: -y, y: x }
    : turns === 2 ? { x: -x, y: -y } : { x: y, y: -x };
  const box = (x, y, bw, bh) => {
    const corners = [point(x, y), point(x + bw, y), point(x, y + bh), point(x + bw, y + bh)];
    const left = Math.min(...corners.map(p => p.x)), top = Math.min(...corners.map(p => p.y));
    const right = Math.max(...corners.map(p => p.x)), bottom = Math.max(...corners.map(p => p.y));
    return { x: left, y: top, w: right - left, h: bottom - top };
  };
  const rotateShape = shape => {
    if (shape.kind === 'circle') return { ...shape, ...point(shape.x, shape.y) };
    if (shape.kind === 'rect') return { ...shape, ...box(shape.x, shape.y, shape.w, shape.h) };
    if (shape.kind === 'polygon' && Array.isArray(shape.points)) {
      const anchor = point(shape.x, shape.y);
      return { ...shape, ...anchor, points: shape.points.map(p => vector(p.x, p.y)) };
    }
    return null;
  };
  const parts = source.parts.map(part => {
    if (part.part === 'obstacle') {
      const shape = rotateShape(part.shape);
      if (!shape) return null;
      return rotateObstacle(part, shape, turns);
    }
    if (part.part === 'gate') return { ...part, ...point(part.x, part.y), w: turns % 2 ? part.h : part.w, h: turns % 2 ? part.w : part.h };
    if (part.part === 'reserve') return { ...part, ...box(part.x, part.y, part.w, part.h) };
    if (part.part === 'spot') return { ...part, ...point(part.x, part.y) };
    if (part.part === 'prop') return { ...part, ...point(part.x, part.y), ...(part.angle !== undefined ? { angle: part.angle + turns * Math.PI / 2 } : {}) };
    return null;
  });
  if (parts.some(part => !part)) return null;
  if (source.decals?.some(decal => !['N', 'E', 'S', 'W'].includes(decal.side))) return null;

  const newW = turns % 2 ? h : w, newH = turns % 2 ? w : h;
  const rotated = { ...element, x: element.x + (w - newW) / 2, y: element.y + (h - newH) / 2,
    template: { ...source, w: newW, h: newH, parts } };
  if (source.appearance) rotated.template.appearance = rotateAppearance(source.appearance, box, point, turns);
  if (source.decals) rotated.template.decals = source.decals.map(decal => ({
    ...decal, ...box(decal.x, decal.y, decal.w, decal.h),
    side: rotateSide(decal.side, turns),
  }));
  if (source.roofs) {
    const roofs = source.roofs.map(roof => {
      const next = structuredClone(roof);
      const size = roof.cellSize ?? cellSize;
      const origin = roof.origin ?? { x: 0, y: 0 };
      // Roof cells are occupied grid boxes. The new origin is the rotated grid's outer
      // top-left corner, which keeps every cell index nonnegative after a quarter turn.
      if (w % size || h % size) return null;
      const rotatedOrigin = turns === 1 ? point(origin.x, origin.y + h)
        : turns === 2 ? point(origin.x + w, origin.y + h)
          : turns === 3 ? point(origin.x + w, origin.y) : point(origin.x, origin.y);
      const gridCell = cell => {
        const cellBox = box(origin.x + cell.x * size, origin.y + cell.y * size, size, size);
        return { x: (cellBox.x - rotatedOrigin.x) / size, y: (cellBox.y - rotatedOrigin.y) / size };
      };
      if (roof.cells) next.cells = roof.cells.map(gridCell);
      if (roof.thresholds) next.thresholds = roof.thresholds.map(gridCell);
      if (roof.bounds) next.bounds = box(roof.bounds.x, roof.bounds.y, roof.bounds.w, roof.bounds.h);
      if (roof.appearance) {
        const bounds = roof.bounds ?? { x: 0, y: 0, w, h };
        const rotatedBounds = box(bounds.x, bounds.y, bounds.w, bounds.h);
        const localPoint = (x, y) => {
          const result = point(bounds.x + x, bounds.y + y);
          return { x: result.x - rotatedBounds.x, y: result.y - rotatedBounds.y };
        };
        const localBox = (x, y, bw, bh) => {
          const result = box(bounds.x + x, bounds.y + y, bw, bh);
          return { ...result, x: result.x - rotatedBounds.x, y: result.y - rotatedBounds.y };
        };
        next.appearance = rotateAppearance({ building: roof.appearance }, localBox, localPoint, turns).building;
        if (roof.appearance.torn) next.appearance.torn = roof.appearance.torn.map(gridCell);
      }
      if (roof.origin || rotatedOrigin.x || rotatedOrigin.y) next.origin = rotatedOrigin;
      return next;
    });
    if (roofs.some(roof => !roof)) return null;
    rotated.template.roofs = roofs;
  }
  return rotated;
}

function rotateSide(side, turns, sides = ['N', 'E', 'S', 'W']) {
  const index = sides.indexOf(side);
  return index < 0 ? null : sides[(index + turns) % 4];
}

function rotateObstacle(part, shape, turns) {
  const next = { ...part, shape };
  if (part.turn !== undefined || part.appearance?.furniture) {
    next.turn = ((part.turn ?? 0) + turns) % 4;
    if (!next.turn) delete next.turn; // as a built piece has it
  }
  if (part.interaction) {
    const side = rotateSide(part.interaction.side, turns);
    if (!side) return null;
    next.interaction = { ...part.interaction, side };
  }
  if (!part.appearance) return next;
  const appearance = { ...part.appearance };
  for (const key of ['car', 'crane']) {
    if (appearance[key] === undefined) continue;
    appearance[key] = rotateSide(appearance[key], turns);
    if (!appearance[key]) return null;
  }
  if (appearance.freightHinge) {
    appearance.freightHinge = rotateSide(appearance.freightHinge, turns, ['NW', 'NE', 'SE', 'SW']);
    if (!appearance.freightHinge) return null;
  }
  if (appearance.torn) {
    appearance.torn = appearance.torn.map(side => rotateSide(side, turns));
    if (appearance.torn.some(side => !side)) return null;
  }
  if (appearance.focalRim) {
    const side = rotateSide(appearance.focalRim.side, turns);
    if (!side) return null;
    appearance.focalRim = { ...appearance.focalRim, side };
  }
  const salvage = appearance.salvage;
  if (salvage) {
    // The original two-state flag cannot express a half turn of an asymmetric piece.
    const start = salvage.angle ?? (salvage.turned ? Math.PI / 2 : 0);
    if (!Number.isFinite(start)) return null;
    const full = 2 * Math.PI;
    const angle = (start % full + turns * Math.PI / 2 + full) % full;
    appearance.salvage = { ...salvage, turned: false, angle };
  }
  return { ...next, appearance };
}

function rotateOval(oval, point) {
  const from = point(oval.x, oval.y), to = point(oval.x + Math.cos(oval.angle), oval.y + Math.sin(oval.angle));
  return { ...oval, ...from, angle: Math.atan2(to.y - from.y, to.x - from.x) };
}
function rotateAppearance(appearance, box, point, turns) {
  const next = structuredClone(appearance);
  for (const key of ['surfaces', 'commercial', 'wear', 'scars', 'fields']) {
    if (next[key]) next[key] = next[key].map(mark => mark.bounds
      ? { ...mark, bounds: box(mark.bounds.x, mark.bounds.y, mark.bounds.w, mark.bounds.h) }
      : mark);
  }
  if (next.lighting?.fields) next.lighting.fields = next.lighting.fields.map(field => ({
    ...field, bounds: box(field.bounds.x, field.bounds.y, field.bounds.w, field.bounds.h),
    ...(field.oval ? { oval: rotateOval(field.oval, point) } : {}),
    ...(field.points ? { points: field.points.map(p => point(p.x, p.y)) } : {}),
    ...(field.focalEdge ? { focalEdge: {
      ...field.focalEdge,
      ...(Number.isFinite(field.focalEdge.x) && Number.isFinite(field.focalEdge.y)
        ? rotateOptionalBox(field.focalEdge, box) : {}),
      ...(field.focalEdge.rimLine ? { rimLine: rotateLine(field.focalEdge.rimLine, point) } : {}),
    } } : {}),
  }));
  // Outline paths turn with their colliders; along-path gaps and pieces keep their distances.
  if (next.outlines) next.outlines = next.outlines.map(outline => ({
    ...outline, points: outline.points.map(p => point(p.x, p.y)),
  }));
  if (next.building?.roofSign) {
    const sign = next.building.roofSign;
    if ([sign.dx, sign.dy, sign.w, sign.h].every(Number.isFinite)) {
      const bounds = box(sign.dx, sign.dy, sign.w, sign.h);
      next.building.roofSign = { ...sign, dx: bounds.x, dy: bounds.y, w: bounds.w, h: bounds.h };
    }
  }
  const neglect = next.building?.neglect;
  if (neglect) {
    if (neglect.fadedPanel && [neglect.fadedPanel.dx, neglect.fadedPanel.dy, neglect.fadedPanel.w, neglect.fadedPanel.h].every(Number.isFinite)) {
      const panel = neglect.fadedPanel, bounds = box(panel.dx, panel.dy, panel.w, panel.h);
      neglect.fadedPanel = { ...panel, dx: bounds.x, dy: bounds.y, w: bounds.w, h: bounds.h };
    }
    for (const key of ['roofDrainStain', 'scorchMark', 'impactCrater', 'vegetationEdge']) {
      const mark = neglect[key];
      if (mark && [mark.dx, mark.dy, mark.w, mark.h].every(Number.isFinite)) {
        const center = point(mark.dx, mark.dy);
        neglect[key] = { ...mark, dx: center.x, dy: center.y, w: turns % 2 ? mark.h : mark.w, h: turns % 2 ? mark.w : mark.h };
      }
    }
    const stain = neglect.floorStain;
    if (stain) {
      const center = Number.isFinite(stain.dx) && Number.isFinite(stain.dy)
        ? point(stain.dx, stain.dy)
        : Number.isFinite(stain.x) && Number.isFinite(stain.y) ? point(stain.x, stain.y) : null;
      if (center) {
        if (Number.isFinite(stain.dx) && Number.isFinite(stain.dy)) {
          stain.dx = center.x; stain.dy = center.y;
        } else { stain.x = center.x; stain.y = center.y; }
        if (Number.isFinite(stain.w) && Number.isFinite(stain.h) && turns % 2) [stain.w, stain.h] = [stain.h, stain.w];
      }
    }
  }
  return next;
}

function rotateOptionalBox(value, box) {
  if (!Number.isFinite(value.w) || !Number.isFinite(value.h)) return { ...value };
  const { x, y, w, h } = box(value.x, value.y, value.w, value.h);
  return { ...value, x, y, w, h };
}

function rotateLine(line, point) {
  const a = point(line.x1, line.y1), b = point(line.x2, line.y2);
  return { ...line, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
}
