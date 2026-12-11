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

/** The cells a shape shares area with. */
function cellsUnder(shape, box, cellSize) {
  const cells = [];
  for (let y = Math.floor(box.y / cellSize); y * cellSize < box.y + box.h; y++) {
    for (let x = Math.floor(box.x / cellSize); x * cellSize < box.x + box.w; x++) {
      if (sharesArea(shape, rect(x * cellSize, y * cellSize, cellSize, cellSize), AREA_TOLERANCE)) cells.push({ x, y });
    }
  }
  return cells;
}

/**
 * Which placed objects break which rule. `objects` are `{ id, name, shapes }` with convex world
 * shapes; `context` holds the brief's `cells` and `cellSize` and the shown fill's `relinquished`
 * cells. With `only`, just those ids are judged, against every object. Returns a map from id to its
 * issues, `{ rule, text }`, in rule order.
 */
export function placementIssues(objects, { cells, cellSize, relinquished = [] }, only = null) {
  const owned = new Set(cells.map(cellKey)), given = new Set(relinquished.map(cellKey));
  const boxes = objects.map(object => object.shapes.map(bounds));
  const judged = objects.map(object => !only || only.has(object.id));
  const found = objects.map(() => ({ overlap: [], outside: new Set(), relinquished: new Set() }));
  objects.forEach((object, i) => {
    if (!judged[i]) return;
    object.shapes.forEach((shape, s) => {
      for (const cell of cellsUnder(shape, boxes[i][s], cellSize)) {
        const key = cellKey(cell);
        if (!owned.has(key)) found[i].outside.add(key);
        if (given.has(key)) found[i].relinquished.add(key);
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
    if (outside.size) list.push({ rule: 'outside', text: `${object.name} falls outside the brief's cells (${plural(outside.size, 'cell')}).` });
    // The handoff, not this rule, decides what happens to those cells; the flag only says it will (20.5).
    if (on.size) list.push({ rule: 'relinquished', text: `${object.name} sits on ${plural(on.size, 'cell')} this fill relinquishes, so the handoff keeps those cells with the fill (Region checks says why).` });
    if (list.length) issues.set(object.id, list);
  });
  return issues;
}

/** One object's geometry, to tell placed or moved objects from those an edit left alone. */
const geometryKey = object => JSON.stringify(object.shapes);

/**
 * The first prevented rule an edit breaks with what it placed: an object that is new, or whose
 * geometry changed. Objects the edit left where they were are never refused, so a brief edit,
 * a deletion or a field change that moves nothing goes through and only flags what it exposes.
 */
export function placementRefusal(before, after, context, prevented) {
  // Counted, so a copy laid exactly over its original is still placed; the later one is the new one.
  const unchanged = new Map();
  for (const object of before) unchanged.set(geometryKey(object), (unchanged.get(geometryKey(object)) ?? 0) + 1);
  const placed = new Set(after.filter(object => {
    const key = geometryKey(object), left = unchanged.get(key) ?? 0;
    if (left) unchanged.set(key, left - 1);
    return !left;
  }).map(object => object.id));
  if (!placed.size || !PLACEMENT_RULES.some(({ key }) => prevented[key])) return null;
  for (const [id, list] of placementIssues(after, context, placed)) {
    if (!placed.has(id)) continue;
    const issue = list.find(each => prevented[each.rule]);
    if (issue) return { id, ...issue };
  }
  return null;
}
