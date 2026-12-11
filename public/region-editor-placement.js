import { bounds, rect } from '../shared/shape.ts';
import { sharesArea } from '../shared/shape-queries.ts';

/**
 * The Region Editor's placement rules (#1734, 20.5.1). Each rule names one kind of placement the
 * author may prevent or allow. They are editor preferences, not reference content: a document
 * carries no record of them, and the flags below are derived from its geometry whenever it is read.
 */
export const PLACEMENT_RULES = Object.freeze([
  { key: 'overlap', label: 'Prevent overlapping objects', short: 'overlap' },
  { key: 'outside', label: 'Prevent placing outside the brief', short: 'outside' },
  { key: 'relinquished', label: 'Prevent placing on relinquished cells', short: 'relinquished' },
]);

/** Every rule starts allowed, so the editor places as it did before the rules existed. */
export const DEFAULT_PREVENTED = Object.freeze({ overlap: false, outside: false, relinquished: false });

export const PLACEMENT_RULES_STORAGE_KEY = 'region-editor.placement-rules';

/** The stored preferences, with any missing or malformed rule left at its default. */
export function loadPreventedRules(storage) {
  let stored = null;
  try { stored = JSON.parse(storage?.getItem(PLACEMENT_RULES_STORAGE_KEY) ?? 'null'); } catch { /* defaults */ }
  const prevented = { ...DEFAULT_PREVENTED };
  for (const { key } of PLACEMENT_RULES) if (typeof stored?.[key] === 'boolean') prevented[key] = stored[key];
  return prevented;
}

export function savePreventedRules(storage, prevented) {
  try { storage?.setItem(PLACEMENT_RULES_STORAGE_KEY, JSON.stringify(prevented)); } catch { /* preferences only */ }
}

/** Contact at an edge or a corner is not a placement on top of something. */
const AREA_TOLERANCE = 1e-6;
const cellKey = cell => `${cell.x},${cell.y}`;
const boxesMeet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Does a shape cover any area the brief doesn't own? The cell scan is bounded by the brief's own
 * extent: past it, each side is one rectangle test, however far the shape reaches (review 1572).
 */
function coversOutside(shape, box, owned, extent, cellSize) {
  const past = [
    box.x < extent.x && rect(box.x, box.y, extent.x - box.x, box.h),
    box.x + box.w > extent.x + extent.w && rect(extent.x + extent.w, box.y, box.x + box.w - extent.x - extent.w, box.h),
    box.y < extent.y && rect(box.x, box.y, box.w, extent.y - box.y),
    box.y + box.h > extent.y + extent.h && rect(box.x, extent.y + extent.h, box.w, box.y + box.h - extent.y - extent.h),
  ];
  if (past.some(area => area && sharesArea(shape, area, AREA_TOLERANCE))) return true;
  const x0 = Math.max(Math.floor(box.x / cellSize), extent.x / cellSize), x1 = Math.min(Math.ceil((box.x + box.w) / cellSize), (extent.x + extent.w) / cellSize);
  const y0 = Math.max(Math.floor(box.y / cellSize), extent.y / cellSize), y1 = Math.min(Math.ceil((box.y + box.h) / cellSize), (extent.y + extent.h) / cellSize);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!owned.has(cellKey({ x, y })) && sharesArea(shape, rect(x * cellSize, y * cellSize, cellSize, cellSize), AREA_TOLERANCE)) return true;
    }
  }
  return false;
}

/**
 * Which placed objects break which rule. `objects` are `{ id, name, shapes }` with convex world
 * shapes; `context` holds the brief's `cells` and `cellSize` and the shown fill's `relinquished`
 * cells. With `only`, just those ids are judged, against every object. Returns a map from id to its
 * issues, `{ rule, text }`, in rule order.
 */
export function placementIssues(objects, { cells, cellSize, relinquished = [] }, only = null) {
  const owned = new Set(cells.map(cellKey));
  const xs = cells.map(cell => cell.x), ys = cells.map(cell => cell.y);
  const extent = cells.length
    ? { x: Math.min(...xs) * cellSize, y: Math.min(...ys) * cellSize, w: (Math.max(...xs) - Math.min(...xs) + 1) * cellSize, h: (Math.max(...ys) - Math.min(...ys) + 1) * cellSize }
    : { x: 0, y: 0, w: 0, h: 0 };
  const given = relinquished.map(cell => ({ cell, area: rect(cell.x * cellSize, cell.y * cellSize, cellSize, cellSize) }));
  const boxes = objects.map(object => object.shapes.map(bounds));
  const judged = objects.map(object => !only || only.has(object.id));
  const found = objects.map(() => ({ overlap: [], outside: false, relinquished: new Set() }));
  objects.forEach((object, i) => {
    if (!judged[i]) return;
    object.shapes.forEach((shape, s) => {
      const box = boxes[i][s];
      if (!found[i].outside) found[i].outside = coversOutside(shape, box, owned, extent, cellSize);
      // Only the declared cells are tested, so the cost follows the fill's relinquished list.
      for (const { cell, area } of given) {
        if (boxesMeet(box, area) && sharesArea(shape, area, AREA_TOLERANCE)) found[i].relinquished.add(cellKey(cell));
      }
    });
    for (let j = 0; j < objects.length; j++) {
      if (j === i || (judged[j] && j < i)) continue;
      const meets = object.shapes.some((a, s) => objects[j].shapes.some((b, t) =>
        boxesMeet(boxes[i][s], boxes[j][t]) && sharesArea(a, b, AREA_TOLERANCE)));
      if (!meets) continue;
      found[i].overlap.push(objects[j].name);
      found[j].overlap.push(object.name);
    }
  });
  const issues = new Map();
  objects.forEach((object, i) => {
    const { overlap, outside, relinquished: on } = found[i], list = [];
    if (overlap.length) list.push({ rule: 'overlap', text: `${object.name} overlaps ${overlap.join(', ')}.` });
    if (outside) list.push({ rule: 'outside', text: `${object.name} falls outside the brief's cells.` });
    // The editor's rule reads the object's selection shapes; whether the handoff keeps the cells is the
    // handoff's own result, which Region checks reports (20.5).
    if (on.size) list.push({ rule: 'relinquished', text: `${object.name} covers ${plural(on.size, 'cell')} this fill relinquishes. Region checks says whether the handoff keeps them.` });
    if (list.length) issues.set(object.id, list);
  });
  return issues;
}

/** One object's geometry, to tell placed or moved objects from those an edit left alone. */
const geometryKey = object => JSON.stringify(object.shapes);

/**
 * The first prevented rule an edit breaks with what it placed. Objects are matched by id, so an
 * object is placed when its id is new or its geometry changed, and a grouped move checks every
 * member it moved (review 1572). Ids must be stable across the edit: callers keep deletions, which
 * renumber loot and core sites, out of the check. Objects left where they were are never refused,
 * so a brief edit or a field change that moves nothing goes through and only flags what it exposes.
 */
export function placementRefusal(before, after, context, prevented) {
  if (!PLACEMENT_RULES.some(({ key }) => prevented[key])) return null;
  const was = new Map(before.map(object => [object.id, geometryKey(object)]));
  const placed = new Set(after.filter(object => was.get(object.id) !== geometryKey(object)).map(object => object.id));
  if (!placed.size) return null;
  for (const [id, list] of placementIssues(after, context, placed)) {
    if (!placed.has(id)) continue;
    const issue = list.find(each => prevented[each.rule]);
    if (issue) return { id, ...issue };
  }
  return null;
}
