import { CONTAINER_COLOURS, NAKED_LOOT, FEATURES } from '/map/tools/drawing.ts';
import { chrome } from '/interface/chrome.js';
import { PLACEABLES, buildPlaceable } from '/map/micro/placeables/index.ts';
import { demandShapes, placeableErrors } from '/map/micro/placeables/placeable.ts';
import {
  AUTHORED_OBSTACLE_KINDS,
  authoredReferenceErrors,
  compileAuthoredReference,
  createAuthoredFill,
  rotatePlaceableParams,
} from '/map/micro/authored-reference.ts';
import { lightHandles, lightOutline, liftLights, moveLight, moveLightHandle, ovalBetween, turnLight } from '/map/micro/authored-light.ts';
import { authoredRunErrors, runLength } from '/map/micro/authored-run.ts';
import { MATERIAL_NAMES, PIECE_NAMES, THEME_NAMES, TINT_NAMES, WEAR_NAMES, isAppearanceName } from '/shared/appearance-names.ts';
import { createBoundaryEditor } from './region-editor-boundary.js';
import { lootFootprint, placeableCatalog, rotateRegionElement } from './region-editor-objects.js';
import { createPlaceablePicker } from './region-editor-placeable-picker.js';
import { createRunEditor } from './region-editor-run-edit.js';
import { PLACEMENT_RULES, loadPreventedRules, placementIssues, placementRefusal, savePreventedRules } from './region-editor-placement.js';
import { CONTAINER_FOOTPRINTS } from '/map/kernel/contract.ts';
import { bounds, circle, outline, rect, transform } from '/shared/shape.ts';
import { EXPLOSIVE_BARREL_BODY } from '/shared/physics/types.ts';
import { convexPieces } from '/shared/shape-construction.ts';
import { contains } from '/shared/shape-queries.ts';

function pointInPolygon(point, vertices) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i], b = vertices[j];
    const intersects = ((a.y > point.y) !== (b.y > point.y))
      && (point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x);
    if (intersects) inside = !inside;
  }
  return inside;
}

function snapWorld(world, cellSize, mode, altKey) {
  if (altKey || mode === 'free') {
    return { x: Math.round(world.x * 100) / 100, y: Math.round(world.y * 100) / 100 };
  }
  const step = mode === 'cell' ? cellSize : mode === 'half' ? cellSize / 2 : cellSize / 4;
  return { x: Math.round(world.x / step) * step, y: Math.round(world.y / step) * step };
}

export function drawWorldShape(ctx, shape, project) {
  if (shape.kind === 'circle') {
    const center = project(shape), edge = project({ x: shape.x + shape.r, y: shape.y });
    ctx.beginPath();
    ctx.arc(center.x, center.y, edge.x - center.x, 0, Math.PI * 2);
    return;
  }
  const pts = outline(shape);
  if (!pts.length) return;
  ctx.beginPath();
  pts.forEach((p, i) => {
    const q = project(p);
    i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
  });
  ctx.closePath();
}

export const lootColor = kind => CONTAINER_COLOURS[kind] ?? NAKED_LOOT;

export function drawLootSite(ctx, site, project, { selected = false, alpha = 1, refused = false } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  drawWorldShape(ctx, lootFootprint(site), project);
  const color = lootColor(site.kind);
  ctx.fillStyle = (refused ? REFUSED_COLOR : color) + '55';
  ctx.strokeStyle = refused ? REFUSED_COLOR : selected ? chrome('accent-hover') : color;
  ctx.lineWidth = selected ? 2.5 : 1.5;
  ctx.fill();
  ctx.stroke();
  // The anchor is the site's own point, with its table, as distinct from the footprint it reserves.
  const anchor = project(site);
  ctx.beginPath();
  ctx.moveTo(anchor.x - 5, anchor.y);
  ctx.lineTo(anchor.x + 5, anchor.y);
  ctx.moveTo(anchor.x, anchor.y - 5);
  ctx.lineTo(anchor.x, anchor.y + 5);
  ctx.stroke();
  const label = site.table ?? (site.tier != null ? `tier ${site.tier}` : '');
  if (label) {
    ctx.font = `11px ${chrome('font')}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = selected ? chrome('accent-hover') : color;
    ctx.fillText(label, anchor.x + 7, anchor.y - 7);
  }
  ctx.restore();
}

/** Which vocabulary each appearance input draws from, and the datalist that offers it. */
const NAME_LISTS = {
  piece: PIECE_NAMES,
  colour: [...MATERIAL_NAMES, ...TINT_NAMES],
  wear: WEAR_NAMES,
  theme: THEME_NAMES,
};

/** Refused placements and objects that break a placement rule (#1734). */
const REFUSED_COLOR = FEATURES.refusal.color;

/** A short wrapped note on a dark plate, placed beside the pointer and kept on the canvas. */
function drawCursorNote(ctx, at, text) {
  ctx.save();
  ctx.font = `12px ${chrome('font')}`;
  // The canvas is drawn in CSS pixels under the device-pixel scale.
  const { a: sx, d: sy } = ctx.getTransform(), viewWidth = ctx.canvas.width / sx, viewHeight = ctx.canvas.height / sy;
  const lines = [];
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last && ctx.measureText(`${last} ${word}`).width <= 260) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const width = Math.max(...lines.map(line => ctx.measureText(line).width)) + 12, height = lines.length * 15 + 8;
  const x = Math.max(4, Math.min(at.x + 14, viewWidth - width - 4)), y = Math.max(4, Math.min(at.y + 14, viewHeight - height - 4));
  ctx.fillStyle = chrome('backdrop');
  ctx.strokeStyle = REFUSED_COLOR;
  ctx.fillRect(x, y, width, height);
  ctx.strokeRect(x, y, width, height);
  ctx.fillStyle = chrome('text');
  ctx.textBaseline = 'top';
  lines.forEach((line, i) => ctx.fillText(line, x + 6, y + 5 + i * 15));
  ctx.restore();
}

function ensureNameLists() {
  for (const [kind, names] of Object.entries(NAME_LISTS)) {
    if (document.getElementById(`author-names-${kind}`)) continue;
    const list = document.createElement('datalist');
    list.id = `author-names-${kind}`;
    list.append(...names.map(name => new Option(name, name)));
    document.body.append(list);
  }
}

/** A labelled number field for an inspector row; `onCommit` gets the parsed value, or undefined when blank. */
function numberField(text, value, { min = 0, step = 'any', optional = false } = {}, onCommit) {
  const label = document.createElement('label'), input = document.createElement('input');
  input.type = 'number';
  input.min = String(min);
  input.step = String(step);
  input.value = value === undefined ? '' : String(value);
  input.setAttribute('aria-label', text);
  input.addEventListener('change', () => onCommit(input.value.trim() === '' ? (optional ? undefined : NaN) : Number(input.value)));
  label.append(text.replace(/^(Gap|Piece) \d+ /, ''), input);
  return label;
}

/** Show a model value in a field, marking a name outside the shared list. */
function setFieldValue(input, value) {
  input.value = value === undefined || value === null ? '' : String(value);
  const kind = input.dataset.nameKind;
  if (!kind) return;
  const unknown = value !== undefined && value !== '' && !isAppearanceName(kind, value);
  input.classList.toggle('unknown-name', unknown);
  if (unknown) input.dataset.tip = `Unknown ${kind} name; the renderer draws it plain.`;
  else delete input.dataset.tip;
}

/**
 * Rows keyed by `key` (the selected item and its list lengths). The rows are rebuilt only when the key
 * changes; otherwise each field takes its value from `values` (by its label) in place. Committing a
 * field on blur therefore leaves the button or field the pointer is on mounted, so its click or focus
 * still lands (review 1471).
 */
function keyedRows(container, key, values, build) {
  if (container.dataset.rowsKey === key) {
    for (const input of container.querySelectorAll('input[aria-label]')) {
      const label = input.getAttribute('aria-label');
      if (label in values) setFieldValue(input, values[label]);
    }
    return;
  }
  container.dataset.rowsKey = key;
  container.replaceChildren(...build());
}

/**
 * A labelled name field: a text input over a datalist, so a name is picked from the shared list or
 * typed freely. A name outside the list is marked, since the renderer will draw it plain.
 */
function nameField(text, kind, value, onCommit, shown = text) {
  const label = document.createElement('label'), input = document.createElement('input');
  input.type = 'text';
  input.setAttribute('list', `author-names-${kind}`);
  input.setAttribute('aria-label', text);
  input.dataset.nameKind = kind;
  input.autocomplete = 'off';
  setFieldValue(input, value);
  input.addEventListener('change', () => onCommit(input.value.trim()));
  label.append(shown.replace(/^(Gap|Piece) \d+ /, ''), input);
  return label;
}

function renderParamFields(container, placeable, params, onChange) {
  container.replaceChildren();
  for (const spec of placeable.params) {
    const label = document.createElement('label');
    label.dataset.tip = spec.summary;
    if (spec.kind === 'boolean') {
      label.className = 'check';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.name = spec.name;
      input.checked = params[spec.name] === true;
      input.addEventListener('change', () => onChange({ ...params, [spec.name]: input.checked }));
      label.append(input, spec.name);
    } else if (spec.kind === 'enum') {
      label.append(spec.name);
      const select = document.createElement('select');
      select.name = spec.name;
      for (const value of spec.values) select.add(new Option(value, value));
      select.value = String(params[spec.name] ?? spec.values[0] ?? '');
      select.addEventListener('change', () => onChange({ ...params, [spec.name]: select.value }));
      label.append(select);
    } else {
      label.append(`${spec.name} (${spec.min}-${spec.max})`);
      const input = document.createElement('input');
      input.type = 'number';
      input.name = spec.name;
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = spec.kind === 'int' ? '1' : 'any';
      input.value = String(params[spec.name] ?? '');
      input.addEventListener('change', () => {
        const nextValue = input.value.trim() === '' ? undefined : Number(input.value);
        onChange({ ...params, [spec.name]: nextValue });
      });
      label.append(input);
    }
    container.append(label);
  }
}

const LIGHT_HINTS = {
  lamp: 'Click where the lamp stands, then where its light ends \u00b7 Esc cancels',
  box: 'Click two opposite corners \u00b7 Esc cancels',
  area: 'Click corners \u00b7 Enter or click the first one to finish \u00b7 Esc cancels',
};

export function createAuthorController(host) {
  const { $ } = host;
  const catalog = placeableCatalog(PLACEABLES, buildPlaceable);
  const labels = new Map(catalog.map(entry => [entry.id, entry.label]));
  const placeableLabel = id => labels.get(id) ?? id;
  const defaultPlaceable = PLACEABLES['cover-piece'] ? 'cover-piece' : catalog[0].id;

  const canvas = $('preview'), menu = $('author-context-menu');
  const toolButtons = [...document.querySelectorAll('[data-author-tool]')];
  const tabButtons = [...document.querySelectorAll('[data-inspector-tab]')];
  const modeButtons = [...document.querySelectorAll('[data-author-mode]')];
  // Brief mode edits what builders receive; Fill mode edits one example of what goes inside it (#1733).
  const briefTools = new Set(['footprint', 'outline', 'portal', 'passable', 'hint']);
  const boundaryTools = new Set([...briefTools, 'relinquish']);
  const modeOf = (name, current) => name === 'hand' ? current : briefTools.has(name) ? 'brief' : 'fill';
  const toolExplain = {
    portal: 'A passable opening builders must keep reachable from every other portal.',
    passable: 'A stretch inside the region that must stay passable, with its clear footprint; not a portal.',
    'strong hint': 'Both sides suggest a wall here; guidance only.',
    'weak hint': 'Only one side suggests a wall here; guidance only.',
  };
  const toolHints = {
    footprint: 'Drag to paint cells. Hold Shift to erase.',
    outline: 'Click corners or drag to trace the region. Press Enter to finish.',
    portal: 'Drag along the outer boundary to draw a portal. Click a portal to select it.',
    passable: 'Drag along an interior grid line to mark it passable. Click a run to select it.',
    hint: 'Drag along the outer boundary to draw a hint. Click a hint to select it.',
    relinquish: 'Drag to mark brief cells this fill gives up to other builders. Hold Shift to erase.',
    loot: 'Choose a loot footprint, then click to place it \u00b7 R turns a container',
    select: 'Click an object to select it. Shift-click toggles objects. Drag empty space for a selection box. Right-click a portal, hint or passable run to edit it in Brief mode.',
    placeable: 'Click to place \u00b7 R rotates \u00b7 A selects',
    polygon: 'Click to add vertices \u00b7 Enter or click first point to close \u00b7 Esc cancels',
    light: 'Click to draw light \u00b7 Esc cancels',
    run: 'Click grid vertices to lay a wall or fence \u00b7 Enter or double-click finishes \u00b7 Esc cancels',
    runEdit: 'Editing a run in place \u00b7 drag a gap end to resize it or a gap to move it \u00b7 drag along the wall to open a gap \u00b7 click a cell or gap to cycle its piece \u00b7 right-click to name or remove \u00b7 Esc returns',
    hand: 'Drag to pan \u00b7 Scroll to zoom \u00b7 A selects',
  };
  let reference = null, savedReference = null;
  /** Which of the reference's fills the editor shows; the brief and notes belong to the whole document. */
  let fillIndex = 0;
  let warnings = [];
  let tool = 'select';
  let mode = 'fill';
  const lastTool = { brief: 'footprint', fill: 'select' };
  let hintChoice = 'weak';
  let inspectorTab = 'tool';
  let selectedIds = [];
  let clipboard = null;
  let pasteCount = 0;
  let lootKind = '';
  /** The Loot tool's container turn, in quarter turns clockwise (#1798); a placed container keeps it. */
  let lootTurn = 0;
  let boundaryPointer = null;
  const boundary = createBoundaryEditor({
    getBrief: () => reference?.brief,
    updateBrief: (brief, status) => edit(() => {
      reference.brief = brief;
      // A fill can only give up cells the brief still owns.
      const owned = new Set(brief.cells.map(cell => `${cell.x},${cell.y}`));
      for (const each of reference.fills) {
        if (!each.relinquished) continue;
        each.relinquished = each.relinquished.filter(cell => owned.has(`${cell.x},${cell.y}`));
        if (!each.relinquished.length) delete each.relinquished;
      }
    }, status),
    getRelinquished: () => fill()?.relinquished ?? [],
    updateRelinquished: (cells, status) => edit(() => {
      if (cells.length) fill().relinquished = cells;
      else delete fill().relinquished;
    }, status),
    getHintStrength: () => hintChoice,
    project: host.project,
    draw: () => { syncBoundaryControls(); host.draw(); },
    setStatus: host.setStatus,
    canvas,
    failingPortals: host.failingPortals,
  });
  /** Run-edit mode (#1736): one selected run's gaps and pieces, edited on the canvas. */
  const runEditor = createRunEditor({
    getRun: id => fill()?.runs?.find(run => run.id === id),
    getCellSize: host.getCellSize,
    project: host.project,
    editRun: (id, change, message) => editItem(id, change, message),
    draw: () => { syncToolUI(); host.draw(); },
    setStatus: host.setStatus,
  });
  let toolPlaceableId = defaultPlaceable;
  let toolParams = structuredClone(PLACEABLES[defaultPlaceable].examples[0]);
  let draftPolygon = [];
  let draftRun = [];
  let hoverWorld = null, hoverAlt = false;
  let dragAction = null;
  const undo = [], redo = [];
  /** Placement rules are editor preferences, kept in the browser rather than the reference (#1734). */
  const prevented = loadPreventedRules(globalThis.localStorage);
  /** Each object's rule issues, derived from the shown fill's geometry after every compile. */
  let placementFlags = new Map();
  /** The shown fill's objects as of the last compile, for the hover preview. */
  let shownObjects = [];
  /** Why the last placement was refused, drawn at the pointer until it moves on. */
  let refusal = null;
  let pointerWorld = null;

  const kindOptions = () => AUTHORED_OBSTACLE_KINDS.map(kind => new Option(kind, kind));
  $('author-poly-kind').replaceChildren(...kindOptions());
  $('author-sel-poly-kind').replaceChildren(...kindOptions());
  $('author-run-kind').replaceChildren(...kindOptions());
  $('author-sel-run-kind').replaceChildren(...kindOptions());
  $('author-run-kind').value = 'ruin-wall';
  ensureNameLists();

  /** The fill being edited: everything placed, as against the brief a builder receives. */
  const fill = () => reference?.fills[fillIndex];

  function entries(f = fill()) {
    if (!reference || !f) return [];
    return [
      // Lights come first, so a click finds what stands in them before it finds them.
      ...(f.lights ?? []).map(item => ({ id: item.id, kind: 'light', item, title: item.oval ? 'Lamp' : 'Lit area', list: f.lights })),
      ...(f.elements ?? []).map(item => ({ id: item.id, kind: 'generated', item, position: item.element, title: item.element.label, list: f.elements })),
      ...(f.loot ?? []).map((item, i) => ({ id: i + 1, kind: 'loot', item, position: item, title: `Loot \u00b7 ${item.kind ?? item.table}`, list: f.loot })),
      ...(f.coreElements ?? []).map((item, i) => ({ id: -i - 1, kind: 'core', item, position: item, title: item.kind, list: f.coreElements })),
      ...f.placeables.map(item => ({ id: item.id, kind: 'placeable', item, title: placeableLabel(item.placeableId), list: f.placeables })),
      ...f.polygons.map(item => ({ id: item.id, kind: 'polygon', item, title: `${item.kind} polygon`, list: f.polygons })),
      ...(f.runs ?? []).map(item => ({ id: item.id, kind: 'run', item, title: `${item.kind} run`, list: f.runs })),
    ];
  }

  const selectedEntries = () => entries().filter(entry => selectedIds.includes(entry.id));
  const findSelected = () => selectedIds.length === 1 ? selectedEntries()[0] : undefined;
  const groupFor = id => fill()?.groups?.find(group => group.includes(id));
  const selectedGroups = () => (fill()?.groups ?? []).filter(group => group.some(id => selectedIds.includes(id)));
  const canGroup = () => selectedIds.length > 1 && groupFor(selectedIds[0])?.length !== selectedIds.length;

  function setGroups(groups) {
    if (groups.length) fill().groups = groups;
    else delete fill().groups;
  }

  function nextId(prefix) {
    const used = new Set(entries().map(entry => entry.id));
    let n = 1;
    while (used.has(`${prefix}-${n}`)) n++;
    return `${prefix}-${n}`;
  }

  const snapshot = () => ({ reference: structuredClone(reference), fillIndex, selectedIds: [...selectedIds] });
  function syncHistory() {
    $('author-undo').disabled = !undo.length;
    $('author-redo').disabled = !redo.length;
  }

  function remember(before) {
    undo.push(before);
    if (undo.length > 50) undo.shift();
    redo.length = 0;
    syncHistory();
  }

  function restoreHistory(from, to, message) {
    if (!from.length || dragAction || boundaryPointer !== null || runEditor.isDragging()) return false;
    to.push(snapshot());
    ({ reference, fillIndex, selectedIds } = from.pop());
    boundary.reset();
    syncBoundaryControls();
    $('author-notes').value = reference.notes;
    compileAndRender(message);
    syncHistory();
    return true;
  }

  /**
   * Every committed edit must leave a document the importer accepts, so Save never writes JSON that
   * Open refuses: a vertex edit that strands a polygon's piece past its new perimeter is refused like
   * any other bad edit (review 1472).
   */
  function assertSaveable() {
    const errors = authoredReferenceErrors(reference);
    if (errors.length) throw new Error(errors.join(' '));
  }

  /** `placing: false` keeps an edit that places nothing, such as a deletion, out of the placement rules. */
  function edit(mutate, message, { placing = true } = {}) {
    if (dragAction) return false;
    const before = snapshot();
    let compiled, state;
    try {
      mutate();
      assertSaveable();
      if (placing) assertPlacement(before);
      compiled = compileAuthoredReference(reference, fill().name);
      state = host.prepareCompiled(compiled);
    } catch (error) {
      ({ reference, fillIndex, selectedIds } = before);
      syncInspector();
      showRefusal(error);
      host.setStatus(`${error instanceof PlacementRefused ? 'Placement' : 'Edit'} refused. ${error.message}`);
      host.draw();
      return false;
    }
    refusal = null;
    remember(before);
    compileAndRender(message, compiled, state);
    return true;
  }

  function placeableBox(item, cellSize) {
    try {
      const built = buildPlaceable(item.placeableId, item.params, cellSize);
      if (!('refused' in built)) {
        return {
          x: item.cell.x * cellSize,
          y: item.cell.y * cellSize,
          w: built.demand.body.w * cellSize,
          h: built.demand.body.h * cellSize,
          placed: built,
        };
      }
    } catch { /* fall back to single-cell handle */ }
    return { x: item.cell.x * cellSize, y: item.cell.y * cellSize, w: cellSize, h: cellSize, placed: null };
  }

  function selectionShapes(entry) {
    if (entry.kind === 'polygon') return [{ kind: 'polygon', x: 0, y: 0, points: entry.item.points }];
    if (entry.kind === 'light') return [{ kind: 'polygon', x: 0, y: 0, points: lightOutline(entry.item) }];
    if (entry.kind === 'loot') return [lootFootprint(entry.item)];
    if (entry.kind === 'run') return runShapes(entry.item, reference.brief.cellSize);
    if (entry.kind === 'generated') return generatedShapes(entry.item.element);
    if (entry.kind === 'placeable') {
      const { x, y, w, h, placed } = placeableBox(entry.item, reference.brief.cellSize);
      const shapes = placed?.elements.flatMap(element => generatedShapes({
        ...element, x: x + element.x, y: y + element.y,
      }));
      return shapes?.length ? shapes : [rect(x, y, w, h)];
    }
    const size = reference.brief.cellSize;
    return [rect(entry.position.x - size / 4, entry.position.y - size / 4, size / 2, size / 2)];
  }

  const entryName = entry => typeof entry.id === 'string' ? entry.id
    : entry.kind === 'loot' ? `loot ${entry.id}` : `${entry.item.kind} site ${-entry.id}`;

  /**
   * A fill's objects as the placement rules read them: convex world shapes, so a concave polygon is
   * its pieces. Light stands on nothing, so no rule reads it. `outline` is what a flag draws: the polygon as authored, the rest as their shapes, each
   * a copy of the committed geometry, so a vertex drag or a refused edit never moves a flag (review 1572).
   */
  function placementObjects(f = fill()) {
    return entries(f).filter(entry => entry.kind !== 'light').map(entry => {
      const polygon = entry.kind === 'polygon', shapes = polygon ? convexPieces([entry.item.points]) : selectionShapes(entry);
      return { id: entry.id, name: entryName(entry), shapes, outline: polygon ? [{ kind: 'polygon', x: 0, y: 0, points: entry.item.points.map(p => ({ ...p })) }] : shapes };
    });
  }

  const placementContext = (f = fill()) => ({ cells: reference.brief.cells, cellSize: reference.brief.cellSize, relinquished: f?.relinquished ?? [] });

  /** Why a click with the Placeable or Loot tool would be refused where the pointer is, if it would. */
  function previewRefusal() {
    if (!hoverWorld || !PLACEMENT_RULES.some(({ key }) => prevented[key])) return null;
    const cellSize = host.getCellSize();
    const candidate = tool === 'placeable'
      ? { kind: 'placeable', item: { placeableId: toolPlaceableId, params: toolParams, cell: { x: Math.floor(hoverWorld.x / cellSize), y: Math.floor(hoverWorld.y / cellSize) } } }
      : tool === 'loot' ? { kind: 'loot', item: lootSite(hoverWorld, hoverAlt) } : null;
    if (!candidate) return null;
    const object = { id: '\u0000candidate', name: tool === 'loot' ? 'This loot' : `This ${placeableLabel(toolPlaceableId)}`, shapes: selectionShapes(candidate) };
    const issues = placementIssues([...shownObjects, object], placementContext(), new Set([object.id])).get(object.id);
    return issues?.find(issue => prevented[issue.rule])?.text ?? null;
  }

  /** A placement a prevented rule refuses, shown at the pointer and in the status line. */
  class PlacementRefused extends Error {}

  /** Refuse the edit if what it placed or moved breaks a prevented rule. Other fills and fill switches are not placements. */
  function assertPlacement(before) {
    if (!PLACEMENT_RULES.some(({ key }) => prevented[key])) return;
    const was = before.reference.fills[before.fillIndex];
    if (before.fillIndex !== fillIndex || before.reference.fills.length !== reference.fills.length || was.name !== fill().name) return;
    const refused = placementRefusal(placementObjects(was), placementObjects(), placementContext(), prevented);
    if (refused) throw new PlacementRefused(refused.text);
  }

  function showRefusal(error) {
    refusal = error instanceof PlacementRefused && pointerWorld ? { world: pointerWorld, text: error.message } : null;
  }

  /** A run's footprint along its whole path, gaps included, so it can be picked, boxed and thumbnailed. */
  function runShapes(run, cellSize) {
    const half = run.thickness / 2;
    return run.points.slice(1).map((b, i) => {
      const a = run.points[i];
      const x0 = Math.min(a.x, b.x) - half, x1 = Math.max(a.x, b.x) + half;
      const y0 = Math.min(a.y, b.y) - half, y1 = Math.max(a.y, b.y) + half;
      return rect(x0 * cellSize, y0 * cellSize, (x1 - x0) * cellSize, (y1 - y0) * cellSize);
    });
  }

  function thumbnail(shapes, color, fixedScale = Infinity, width = 64, height = 40) {
    const icon = document.createElement('canvas');
    icon.width = width;
    icon.height = height;
    icon.setAttribute('aria-hidden', 'true');
    const ctx = icon.getContext('2d');
    const boxes = shapes.map(bounds);
    const x = Math.min(...boxes.map(box => box.x));
    const y = Math.min(...boxes.map(box => box.y));
    const w = Math.max(...boxes.map(box => box.x + box.w)) - x;
    const h = Math.max(...boxes.map(box => box.y + box.h)) - y;
    const padX = Math.max(12, Math.round(width * 0.15));
    const padY = Math.max(10, Math.round(height * 0.2));
    const scale = Math.min((width - padX) / Math.max(w, 1), (height - padY) / Math.max(h, 1), fixedScale);
    const project = p => ({ x: width / 2 + (p.x - x - w / 2) * scale, y: height / 2 + (p.y - y - h / 2) * scale });
    ctx.fillStyle = color + '55';
    ctx.strokeStyle = color;
    for (const shape of shapes) {
      drawWorldShape(ctx, shape, project);
      ctx.fill();
      ctx.stroke();
    }
    return icon;
  }

  function paletteItem(id, label, icon, choose) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.kind = id;
    button.append(icon, label);
    button.addEventListener('click', choose);
    return button;
  }

  const lootNames = { 'gun-case': 'Gun case', 'starred-case': 'Starred case', 'ammo-canister': 'Ammo canister' };
  function lootSite(world, altKey) {
    const cellSize = host.getCellSize(), snap = $('author-poly-snap').value;
    const position = snap === 'cell' && !altKey
      ? { x: (Math.floor(world.x / cellSize) + 0.5) * cellSize, y: (Math.floor(world.y / cellSize) + 0.5) * cellSize }
      : snapWorld(world, cellSize, snap, altKey);
    return { ...position, table: $('author-loot-table').value, ...(lootKind && { kind: lootKind }), ...(lootKind && lootTurn && { turn: lootTurn }) };
  }

  function setInspectorTab(tab) {
    if (!tabButtons.length) return;
    inspectorTab = tab === 'general' ? 'general' : 'tool';
    for (const button of tabButtons) {
      const active = button.dataset.inspectorTab === inspectorTab;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    }
    $('author-tool-pane').hidden = inspectorTab !== 'tool';
    $('author-general-pane').hidden = inspectorTab !== 'general';
  }

  const picker = createPlaceablePicker({
    $, catalog, paletteItem,
    canOpen: () => !!reference,
    selectedId: () => toolPlaceableId,
    preview(id, width, height) {
      const params = PLACEABLES[id].examples[0];
      const shapes = selectionShapes({ kind: 'placeable', item: { placeableId: id, params, cell: { x: 0, y: 0 } } });
      return thumbnail(shapes, chrome('accent'), Infinity, width, height);
    },
    select(id) {
      toolPlaceableId = id;
      toolParams = structuredClone(PLACEABLES[id].examples[0]);
    },
    syncToolUI,
    draw: () => host.draw(),
    focusCanvas: () => canvas.focus(),
  });

  function buildPalettes() {
    picker.buildPalette();
    $('author-loot-palette').replaceChildren(...['', ...Object.keys(CONTAINER_FOOTPRINTS)].map(kind =>
      paletteItem(kind, lootNames[kind] ?? 'Loose loot', thumbnail([lootFootprint({ x: 0, y: 0, kind })], lootColor(kind), 0.65),
        () => {
          lootKind = kind;
          syncToolUI();
          host.draw();
        })));
  }

  function syncBoundaryControls() {
    const selectedRun = boundary.selectedRunLabel();
    const drawingBoundary = boundaryTools.has(tool);
    $('author-boundary-controls').hidden = !reference || !(drawingBoundary || selectedRun);
    $('author-empty-inspector').hidden = drawingBoundary || !!selectedRun || !!selectedIds.length;
    $('author-outline-actions').hidden = tool !== 'outline';
    $('author-finish-outline').disabled = boundary.outlineSize() < 3;
    $('author-cancel-outline').disabled = !boundary.outlineSize();
    $('author-delete-run').hidden = !(selectedRun || ['portal', 'hint', 'passable'].includes(tool));
    $('author-delete-run').disabled = !selectedRun;
    $('author-boundary-title').textContent = tool === 'relinquish' && !selectedRun ? 'Relinquished cells' : 'Region geometry';
    // A new hint is drawn strong or weak as chosen; a selected hint can be flipped.
    const strength = boundary.selectedHintStrength();
    $('author-hint-options').hidden = tool !== 'hint';
    for (const choice of ['strong', 'weak']) $(`author-hint-${choice}`).setAttribute('aria-pressed', String(hintChoice === choice));
    $('author-toggle-hint-strength').hidden = strength === null;
    if (strength) $('author-toggle-hint-strength').textContent = strength === 'strong' ? 'Make weak' : 'Make strong';
    $('author-merge-portal').hidden = !boundary.canMergeSelected();
    const help = $('author-boundary-help');
    const explain = toolExplain[selectedRun ?? (tool === 'hint' ? `${hintChoice} hint` : tool)];
    const text = `${selectedRun ? `Selected ${selectedRun}. Press Delete to remove it.` : toolHints[tool]}${explain ? ` ${explain}` : ''}`;
    if (!$('author-boundary-controls').hidden && help.textContent !== text) help.textContent = text;
  }

  function syncToolUI() {
    syncBoundaryControls();
    for (const button of toolButtons) {
      button.disabled = !reference;
      button.setAttribute('aria-pressed', String(button.dataset.authorTool === tool));
    }
    for (const button of modeButtons) {
      button.disabled = !reference;
      button.setAttribute('aria-pressed', String(button.dataset.authorMode === mode));
    }
    $('author-brief-tools').hidden = mode !== 'brief';
    $('author-fill-tools').hidden = mode !== 'fill';
    $('author-placement-rules').hidden = !reference || mode !== 'fill';
    $('author-hint').textContent = reference ? toolHints[runEditor.isActive() ? 'runEdit' : tool] : '';
    $('author-run-edit').textContent = runEditor.isActive() ? 'Finish editing in place (Esc)' : 'Edit gaps and pieces in place (E)';
    canvas.classList.toggle('run-editing', runEditor.isActive());
    $('author-placeable-controls').hidden = tool !== 'placeable';
    $('author-poly-controls').hidden = tool !== 'polygon';
    $('author-run-controls').hidden = tool !== 'run';
    $('author-light-controls').hidden = tool !== 'light';
    $('author-light-finish').hidden = $('author-light-shape').value !== 'area';
    if (tool === 'light') $('author-hint').textContent = LIGHT_HINTS[$('author-light-shape').value];
    $('author-loot-controls').hidden = tool !== 'loot';
    $('author-loot-turn').textContent = lootKind ? `Turned ${90 * lootTurn}\u00b0 \u00b7 R turns it` : '';
    canvas.classList.toggle('tool-draw', !!reference && (boundaryTools.has(tool) || tool === 'loot'));
    for (const [id, active] of [['author-placeable-id', toolPlaceableId], ['author-loot-palette', lootKind]]) {
      for (const button of $(id).children) button.setAttribute('aria-pressed', String(button.dataset.kind === active));
    }
    canvas.classList.toggle('tool-select', !!reference && tool === 'select');
    canvas.classList.toggle('tool-placeable', !!reference && tool === 'placeable');
    canvas.classList.toggle('tool-polygon', !!reference && drafting());
    canvas.classList.toggle('tool-run', !!reference && tool === 'run');
    canvas.classList.toggle('tool-hand', !!reference && tool === 'hand');
    if (tool === 'placeable') {
      const placeable = PLACEABLES[toolPlaceableId];
      $('author-placeable-selected-name').textContent = placeableLabel(toolPlaceableId);
      $('author-placeable-summary').textContent = placeable.summary;
      renderParamFields($('author-placeable-params'), placeable, toolParams, next => {
        const errors = placeableErrors(placeable, next);
        if (errors.length) {
          host.setStatus(errors.join(' '));
          syncToolUI();
          return;
        }
        toolParams = next;
        syncToolUI();
        host.draw();
      });
      if (!placeable.params.length) {
        const note = document.createElement('p');
        note.className = 'author-meta';
        note.textContent = 'No adjustable parameters.';
        $('author-placeable-params').append(note);
      }
      $('author-rotate-tool').disabled = !rotatePlaceableParams(placeable, toolParams);
    }
  }

  /**
   * Run-edit mode edits the one selected run. Any change that leaves another selection, or removes
   * the run, ends it: duplicate, paste, undo or anything else that sets `selectedIds` (review 1582).
   */
  function reconcileRunEdit() {
    const id = runEditor.id();
    if (id === null || selectedIds.length !== 1 || selectedIds[0] !== id) runEditor.exit(false);
  }

  function syncInspector(selectionOnly = false) {
    reconcileRunEdit();
    const sel = findSelected();
    const groups = selectedGroups();
    const singleGroup = groups.length === 1 && groups[0].length === selectedIds.length;
    $('author-selected-controls').hidden = !selectedIds.length;
    syncBoundaryControls();
    $('author-selected-title').textContent = sel?.kind === 'generated' ? `Imported \u00b7 ${sel.title}` : sel?.title ?? (singleGroup
      ? `Group · ${selectedIds.length} objects` : `${selectedIds.length} objects selected`);
    $('author-group-selected').hidden = !canGroup();
    $('author-ungroup-selected').hidden = !groups.length;
    $('author-delete-selected').textContent = sel ? 'Delete item' : 'Delete selected objects';
    $('author-item-note').closest('label').hidden = !sel || (!!sel.position && sel.kind !== 'generated');
    $('author-selected-placeable').hidden = sel?.kind !== 'placeable';
    $('author-selected-polygon').hidden = sel?.kind !== 'polygon';
    $('author-selected-run').hidden = sel?.kind !== 'run';
    $('author-selected-light').hidden = sel?.kind !== 'light';
    $('author-take-lights').hidden = sel?.kind !== 'generated' || !sel.item.element.template.appearance?.lighting?.fields?.length;
    $('author-selected-dressing').hidden = sel?.kind !== 'run' && sel?.kind !== 'polygon';
    $('author-selected-loot').hidden = sel?.kind !== 'loot';
    $('author-selected-generated').hidden = !sel?.position;
    $('author-rotate-selected').disabled = !rotationFor(sel);
    if (sel) {
      $('author-item-note').value = sel.item.note ?? '';
      if (sel.kind === 'placeable') {
        $('author-sel-cell-x').value = String(sel.item.cell.x);
        $('author-sel-cell-y').value = String(sel.item.cell.y);
        const desc = PLACEABLES[sel.item.placeableId];
        renderParamFields($('author-selected-params'), desc, sel.item.params, next => {
          const errors = placeableErrors(desc, next);
          if (errors.length) {
            host.setStatus(errors.join(' '));
            syncInspector();
            return;
          }
          edit(() => { sel.item.params = next; });
        });
      } else if (sel.kind === 'polygon') {
        $('author-sel-poly-kind').value = sel.item.kind;
        $('author-sel-poly-points').textContent = `${sel.item.points.length} vertices`;
        renderDressing(sel);
      } else if (sel.kind === 'light') {
        renderLight(sel);
      } else if (sel.kind === 'run') {
        $('author-sel-run-kind').value = sel.item.kind;
        $('author-sel-run-thickness').value = String(sel.item.thickness);
        $('author-sel-run-info').textContent = `${sel.item.points.length} points \u00b7 ${runLength(sel.item.points)} cells long`;
        renderGaps(sel);
        renderDressing(sel);
      } else {
        $('author-sel-generated-x').value = String(sel.position.x);
        $('author-sel-generated-y').value = String(sel.position.y);
        if (sel.kind === 'loot') {
          $('author-sel-loot-kind').value = sel.item.kind ?? '';
          $('author-sel-loot-table').value = sel.item.table;
          $('author-sel-loot-turn').textContent = sel.item.kind ? `Turned ${90 * (sel.item.turn ?? 0)}\u00b0 \u00b7 R turns it` : '';
        }
      }
    }

    const list = $('author-items');
    const objects = entries().reverse();
    $('author-object-count').textContent = `${objects.length} ${objects.length === 1 ? 'object' : 'objects'}`;
    if (selectionOnly) {
      for (const [index, entry] of objects.entries()) {
        const button = list.children[index]?.querySelector('button');
        if (selectedIds.includes(entry.id)) button?.setAttribute('aria-current', 'true');
        else button?.removeAttribute('aria-current');
      }
      if (sel) list.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', container: 'nearest' });
      return;
    }
    if (!objects.length) {
      const empty = document.createElement('li');
      empty.className = 'author-meta';
      empty.textContent = 'No objects in this region.';
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(...objects.map(entry => {
      const li = document.createElement('li'), btn = document.createElement('button');
      btn.type = 'button';
      if (selectedIds.includes(entry.id)) btn.setAttribute('aria-current', 'true');
      const title = document.createElement('span');
      title.textContent = entry.title;
      btn.append(thumbnail(selectionShapes(entry), entry.kind === 'loot' ? lootColor(entry.item.kind) : chrome('success')), title);
      // A generated template brought in whole is not a way to place a concept: it says so (20.8, #1800).
      if (entry.kind === 'generated') {
        const tag = document.createElement('small');
        tag.className = 'author-imported';
        tag.textContent = 'Imported';
        btn.append(tag);
      }
      if (typeof entry.id === 'string') {
        const id = document.createElement('small');
        id.textContent = entry.id;
        btn.append(id);
      }
      if (entry.item.note) btn.dataset.tip = entry.item.note;
      btn.addEventListener('click', event => { setInspectorTab('tool'); setTool('select'); select(entry.id, event.shiftKey); canvas.focus(); });
      btn.addEventListener('contextmenu', event => {
        event.preventDefault();
        setInspectorTab('tool');
        setTool('select');
        if (!selectedIds.includes(entry.id)) select(entry.id);
        showMenu(event, objectActions());
      });
      li.append(btn);
      return li;
    }));
    if (sel) list.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', container: 'nearest' });
  }

  /** Edit one run or polygon by id, so a stale row never writes to a replaced reference; bad edits are refused. */
  function editItem(id, change, message) {
    return edit(() => {
      const entry = entries().find(candidate => candidate.id === id);
      if (!entry) throw new Error('That item is gone.');
      change(entry.item);
    }, message);
  }

  function rowButton(text, label, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    if (text === '\u00d7' && globalThis.lucide?.icons?.X) {
      const icon = globalThis.lucide.createElement(globalThis.lucide.icons.X);
      icon.setAttribute('aria-hidden', 'true');
      button.classList.add('ui-icon-button');
      button.append(icon);
      button.dataset.tip = label;
    } else {
      button.textContent = text;
    }
    button.setAttribute('aria-label', label);
    button.addEventListener('click', onClick);
    return button;
  }

  const rowsHeading = text => Object.assign(document.createElement('h4'), { textContent: text });

  function renderGaps(sel) {
    const { id, item } = sel, gaps = item.gaps ?? [];
    const values = Object.fromEntries(gaps.flatMap((gap, i) => [[`Gap ${i + 1} at`, gap.at], [`Gap ${i + 1} span`, gap.span], [`Gap ${i + 1} piece`, gap.piece]]));
    keyedRows($('author-sel-gaps'), `${id}|${gaps.length}`, values, () => [
      rowsHeading('Gaps (cells along the run)'),
      ...(item.gaps ?? []).map((gap, i) => {
        const row = document.createElement('div');
        row.className = 'author-row';
        const n = i + 1;
        row.append(
          numberField(`Gap ${n} at`, gap.at, { step: 1 }, value => editItem(id, run => { run.gaps[i].at = value; })),
          numberField(`Gap ${n} span`, gap.span, { min: 1, step: 1 }, value => editItem(id, run => { run.gaps[i].span = value; })),
          nameField(`Gap ${n} piece`, 'piece', gap.piece, value => editItem(id, run => {
            if (value) run.gaps[i].piece = value;
            else delete run.gaps[i].piece;
          })),
          rowButton('\u00d7', `Remove gap ${n}`, () => editItem(id, run => {
            run.gaps.splice(i, 1);
            if (!run.gaps.length) delete run.gaps;
          }, 'Removed gap.')),
        );
        return row;
      }),
      rowButton('Add gap', 'Add gap', () => editItem(id, run => {
        // Read the live run: an undo since these rows were built may have replaced it.
        const length = runLength(run.points), taken = run.gaps ?? [];
        let at = 0;
        while (at < length && taken.some(gap => at >= gap.at && at < gap.at + gap.span)) at++;
        if (at >= length) throw new Error('The run has no free cell for another gap.');
        (run.gaps ??= []).push({ at, span: 1 });
      }, 'Added gap.')),
    ]);
  }

  /** A selected light's parameters. Distances are in cells. */
  function renderLight({ id, item }) {
    const size = reference.brief.cellSize, cells = value => value === undefined ? undefined : Math.round(value / size * 100) / 100;
    const optional = key => value => editItem(id, light => { if (value === undefined) delete light[key]; else light[key] = value; });
    const oval = item.oval;
    const values = { Tint: item.tint, Intensity: item.intensity, Brightness: item.brightness, 'Edge fade': cells(item.falloff ?? 0),
      ...(oval ? { Length: cells(2 * oval.rx), Width: cells(2 * oval.ry), 'Brightest at': oval.hot, 'Lit core': oval.core } : {}) };
    keyedRows($('author-sel-light'), `${id}|${!!oval}`, values, () => {
      const row = (...fields) => { const div = document.createElement('div'); div.className = 'author-row'; div.append(...fields); return div; };
      const indoor = document.createElement('label'), box = document.createElement('input');
      box.type = 'checkbox';
      box.id = 'author-sel-light-indoor';
      box.addEventListener('change', () => editItem(id, light => { if (box.checked) light.indoor = true; else delete light.indoor; }));
      indoor.className = 'check';
      indoor.dataset.tip = 'Light inside a building, which stays off the roof over it.';
      indoor.append(box, 'Indoors');
      return [
        row(nameField('Tint', 'colour', item.tint, value => editItem(id, light => { light.tint = value; }))),
        row(numberField('Intensity', item.intensity, { step: 0.05 }, value => editItem(id, light => { light.intensity = value; })),
          numberField('Brightness', item.brightness, { min: 1, step: 0.1, optional: true }, optional('brightness'))),
        ...(oval ? [
          row(numberField('Length', values.Length, { step: 0.5 }, value => editItem(id, light => {
            const [foot, tip] = lightHandles(light), reach = value * size / (2 * light.oval.rx);
            light.oval = ovalBetween(foot, { x: foot.x + (tip.x - foot.x) * reach, y: foot.y + (tip.y - foot.y) * reach }, light.oval);
          })), numberField('Width', values.Width, { step: 0.5 }, value => editItem(id, light => { light.oval.ry = value * size / 2; }))),
          row(numberField('Brightest at', oval.hot, { min: -0.95, step: 0.05 }, value => editItem(id, light => { light.oval.hot = value; })),
            numberField('Lit core', oval.core, { step: 0.05, optional: true }, value => editItem(id, light => {
              if (value === undefined) delete light.oval.core; else light.oval.core = value;
            }))),
        ] : [row(numberField('Edge fade', values['Edge fade'], { step: 0.25 }, value => editItem(id, light => { light.falloff = value * size; })))]),
        indoor,
      ];
    });
    $('author-sel-light-indoor').checked = item.indoor === true;
  }

  /** Turn an imported object's own light into lights to edit. */
  function takeLights() {
    const sel = findSelected();
    if (sel?.kind !== 'generated') return false;
    return edit(() => {
      const made = [];
      const { element, lights } = liftLights(sel.item.element, () => '');
      for (const light of lights) { (fill().lights ??= []).push({ ...light, id: nextId('light') }); made.push(fill().lights.at(-1).id); }
      if (element) sel.item.element = element;
      else sel.list.splice(sel.list.indexOf(sel.item), 1);
      setGroups((fill().groups ?? []).filter(group => element || !group.includes(sel.id)));
      selectedIds = made;
    }, `Took the light off ${sel.title}.`, { placing: false });
  }

  /** Pieces and appearance names for a selected run or polygon; the names sit in the collapsed Appearance section (20.8). */
  function renderDressing(sel) {
    const { id, item, kind } = sel;
    const pieces = item.pieces ?? [];
    const values = Object.fromEntries(pieces.flatMap((piece, i) => [[`Piece ${i + 1} name`, piece.name], [`Piece ${i + 1} at`, piece.at], [`Piece ${i + 1} span`, piece.span]]));
    // Only runs have pieces; a polygon keeps its appearance names (#1733).
    if (kind !== 'run') {
      $('author-sel-pieces').replaceChildren();
      delete $('author-sel-pieces').dataset.rowsKey;
    } else keyedRows($('author-sel-pieces'), `${kind}|${id}|${pieces.length}`, values, () => [
      rowsHeading('Pieces (cells along the run)'),
      ...(item.pieces ?? []).map((piece, i) => {
        const row = document.createElement('div'), n = i + 1;
        row.className = 'author-row';
        row.append(
          nameField(`Piece ${n} name`, 'piece', piece.name, value => editItem(id, target => { target.pieces[i].name = value; })),
          numberField(`Piece ${n} at`, piece.at, { step: 1 }, value => editItem(id, target => { target.pieces[i].at = value; })),
          numberField(`Piece ${n} span`, piece.span, { step: 1, optional: true }, value => editItem(id, target => {
            if (value === undefined) delete target.pieces[i].span;
            else target.pieces[i].span = value;
          })),
          rowButton('\u00d7', `Remove piece ${n}`, () => editItem(id, target => {
            target.pieces.splice(i, 1);
            if (!target.pieces.length) delete target.pieces;
          }, 'Removed piece.')),
        );
        return row;
      }),
      rowButton('Add piece', 'Add piece', () => editItem(id, target => { (target.pieces ??= []).push({ name: 'post', at: 0 }); }, 'Added piece.')),
    ]);
    const appearance = item.appearance ?? {};
    const setName = key => value => editItem(id, target => {
      if (value) (target.appearance ??= {})[key] = value;
      else if (target.appearance) delete target.appearance[key];
      if (target.appearance && !Object.keys(target.appearance).length) delete target.appearance;
    });
    const names = { Material: appearance.material, Wear: appearance.wear, Theme: appearance.theme };
    keyedRows($('author-sel-appearance'), `${kind}|${id}`, names, () => {
      const row = document.createElement('div');
      row.className = 'author-row appearance-row';
      row.append(
        nameField('Material', 'colour', appearance.material, setName('material')),
        nameField('Wear', 'wear', appearance.wear, setName('wear')),
        nameField('Theme', 'theme', appearance.theme, setName('theme')),
      );
      return [row];
    });
  }

  function select(id, toggle = false) {
    if (toggle && id === null) return;
    const members = id === null ? [] : groupFor(id) ?? [id];
    const next = !toggle ? members
      : selectedIds.includes(id) ? selectedIds.filter(selected => !members.includes(selected)) : [...selectedIds, ...members];
    setSelection(next);
  }

  function setSelection(ids) {
    ids = [...new Set(ids.flatMap(id => groupFor(id) ?? [id]))];
    if (ids.length !== 1 || ids[0] !== runEditor.id()) runEditor.exit(false);
    const clearedRun = boundary.clearSelection();
    if (!clearedRun && ids.length === selectedIds.length && ids.every(id => selectedIds.includes(id))) return;
    selectedIds = ids;
    syncInspector(true);
    host.draw();
  }

  /** Runs belong to the brief, so selecting one moves to Brief mode with that run's own tool. */
  function selectBoundaryRun(run) {
    setSelection([]);
    setTool({ portals: 'portal', hints: 'hint', internalGuaranteed: 'passable' }[run.field]);
    boundary.selectRun(run);
  }

  function compileAndRender(statusText = 'Region updated.', precompiled, prebuiltState) {
    const compiled = precompiled ?? compileAuthoredReference(reference, fill().name);
    // Flags come from the geometry alone, so they show again whenever a document is opened (#1734).
    shownObjects = placementObjects();
    placementFlags = placementIssues(shownObjects, placementContext());
    warnings = [...compiled.warnings, ...[...placementFlags.values()].flat().map(issue => `Placement: ${issue.text}`)];
    const { type, seed, cells, portals } = reference.brief;
    $('author-brief-summary').textContent = `Seed ${seed} \u00b7 ${cells.length} cells`;
    const generalSummary = $('author-general-summary');
    if (generalSummary) {
      const items = [
        ['Type', type],
        ['Seed', String(seed)],
        ['Cells', String(cells.length)],
        ['Portals', String(portals.length)],
        ['Body profile', reference.bodyProfile ?? reference.brief.bodyProfile ?? 'live'],
      ];
      generalSummary.replaceChildren(...items.flatMap(([label, value]) => {
        const dt = document.createElement('dt'), dd = document.createElement('dd');
        dt.textContent = label;
        dd.textContent = value;
        return [dt, dd];
      }));
    }
    syncFillUI();
    syncInspector();
    host.applyCompiled({ ...compiled, warnings }, statusText, prebuiltState);
  }

  /** The picker, name and note of the active fill. A field being typed in is left alone. */
  function syncFillUI() {
    const select = $('author-fill-select');
    const fills = reference?.fills ?? [];
    select.replaceChildren(...fills.map((each, i) => new Option(each.name, String(i))));
    if (reference) select.value = String(fillIndex);
    select.disabled = !reference;
    for (const id of ['author-fill-new', 'author-fill-duplicate', 'author-fill-rename']) $(id).disabled = !reference;
    $('author-fill-delete').disabled = fills.length < 2;
    const name = $('author-fill-name'), note = $('author-fill-note');
    name.disabled = note.disabled = !reference;
    if (document.activeElement !== name) name.value = fill()?.name ?? '';
    if (document.activeElement !== note) note.value = fill()?.note ?? '';
  }

  function enter(document, compiled, state, isNew = false) {
    runEditor.exit(false);
    reference = structuredClone(document);
    fillIndex = 0;
    // A record of an earlier save; the live check replaces it, and Save writes it afresh (#1738).
    for (const each of reference.fills) delete each.portalPromiseBroken;
    savedReference = isNew ? null : JSON.stringify(reference);
    selectedIds = [];
    draftPolygon = [];
    draftRun = [];
    hoverWorld = null;
    dragAction = null;
    undo.length = redo.length = 0;
    tool = 'select';
    mode = 'fill';
    lastTool.brief = 'footprint';
    lastTool.fill = 'select';
    $('author-document-title').textContent = `${reference.brief.type[0].toUpperCase()}${reference.brief.type.slice(1)} region`;
    boundaryPointer = null;
    boundary.setTool(null);
    buildPalettes();
    $('author-notes').value = reference.notes;
    $('author-objects-panel').hidden = false;
    $('author-panel').hidden = false;
    $('author-empty-canvas').hidden = true;
    setInspectorTab('tool');
    syncHistory();
    syncToolUI();
    compileAndRender(`Opened ${reference.brief.type} region.`, compiled, state);
  }

  function setTool(nextTool) {
    if (!reference) return;
    setInspectorTab('tool');
    if (tool === nextTool || dragAction || boundaryPointer !== null || runEditor.isDragging()) return;
    runEditor.exit(false);
    if (drafting()) draftPolygon = [];
    if (tool === 'run') draftRun = [];
    refusal = null;
    tool = nextTool;
    mode = modeOf(tool, mode);
    if (tool !== 'hand') lastTool[mode] = tool;
    if (boundaryTools.has(tool)) selectedIds = [];
    boundary.setTool(boundaryTools.has(tool) ? tool : null);
    syncInspector(true);
    hoverWorld = null;
    syncToolUI();
    host.draw();
  }

  /** `Fill N` for the first N no fill uses. */
  function freeFillName() {
    const names = new Set(reference.fills.map(each => each.name));
    let n = 1;
    while (names.has(`Fill ${n}`)) n++;
    return `Fill ${n}`;
  }

  /** Show another fill. Not a document edit: the brief and every fill stay as they are. */
  function switchFill(index) {
    if (!reference || index === fillIndex || !(index >= 0 && index < reference.fills.length) || dragAction || boundaryPointer !== null) {
      syncFillUI();
      return false;
    }
    let compiled, state;
    try {
      compiled = compileAuthoredReference(reference, reference.fills[index].name);
      state = host.prepareCompiled(compiled);
    } catch (error) {
      syncFillUI();
      host.setStatus(`Could not show that fill. ${error.message}`);
      return false;
    }
    runEditor.exit(false);
    fillIndex = index;
    selectedIds = [];
    draftPolygon = [];
    draftRun = [];
    hoverWorld = null;
    boundary.clearSelection();
    compileAndRender(`Showing ${fill().name}.`, compiled, state);
    return true;
  }

  function newFill() {
    if (!reference) return false;
    const name = freeFillName();
    return edit(() => {
      reference.fills.push(createAuthoredFill(name));
      fillIndex = reference.fills.length - 1;
      selectedIds = [];
      draftPolygon = [];
      draftRun = [];
    }, `Added ${name}.`);
  }

  function duplicateFill() {
    if (!reference) return false;
    const source = fill(), stem = `${source.name} copy`;
    const names = new Set(reference.fills.map(each => each.name));
    let name = stem, n = 2;
    while (names.has(name)) name = `${stem} ${n++}`;
    return edit(() => {
      reference.fills.push({ ...structuredClone(source), name });
      fillIndex = reference.fills.length - 1;
      selectedIds = [];
      draftPolygon = [];
      draftRun = [];
    }, `Duplicated ${source.name} as ${name}.`);
  }

  function renameFill() {
    if (!reference) return false;
    const name = $('author-fill-name').value.trim();
    if (name === fill().name) return true;
    return edit(() => { fill().name = name; }, `Renamed the fill to ${name}.`);
  }

  function deleteFill() {
    if (!reference) return false;
    if (reference.fills.length < 2) {
      host.setStatus('Edit refused. A reference needs at least one fill.');
      return false;
    }
    const name = fill().name;
    return edit(() => {
      reference.fills.splice(fillIndex, 1);
      fillIndex = Math.min(fillIndex, reference.fills.length - 1);
      selectedIds = [];
      draftPolygon = [];
      draftRun = [];
    }, `Deleted ${name}.`);
  }

  /** Switch between Brief and Fill, landing on the tool last used in that mode. */
  function setMode(next) {
    if (!reference || dragAction || boundaryPointer !== null || modeOf(tool, mode) === next) return;
    setTool(lastTool[next]);
  }

  /** The Light tool shares the Polygon tool's draft: corners of an area, two corners of a box, or a lamp's foot and far end. */
  const drafting = () => tool === 'polygon' || tool === 'light';

  function draftedLight(points) {
    const size = reference.brief.cellSize, shape = $('author-light-shape').value, [a, b] = points;
    if (shape === 'lamp') return { oval: ovalBetween(a, b, { ry: Math.max(size / 2, Math.hypot(b.x - a.x, b.y - a.y) * 0.3), hot: -0.55 }) };
    return { points: shape === 'box' ? [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }] : points };
  }

  function commitLight() {
    const area = $('author-light-shape').value === 'area';
    if (area && draftPolygon.length < 3) {
      host.setStatus('Need at least 3 corners to finish a lit area.');
      return false;
    }
    const id = nextId('light'), points = draftPolygon.map(p => ({ ...p }));
    if (!edit(() => {
      (fill().lights ??= []).push({ id, ...draftedLight(points), tint: $('author-light-tint').value, intensity: 0.45, brightness: 1.5 });
      selectedIds = [id];
    }, 'Added light.')) return false;
    draftPolygon = [];
    host.draw();
    return true;
  }

  function commitPolygon() {
    if (!reference) return false;
    if (tool === 'light') return commitLight();
    if (draftPolygon.length < 3) {
      host.setStatus('Need at least 3 vertices to close a polygon.');
      return false;
    }
    const id = nextId('poly');
    // A refused polygon keeps its draft, so the author can move a vertex and finish again.
    if (edit(() => {
      fill().polygons.push({ id, kind: $('author-poly-kind').value, points: [...draftPolygon] });
      selectedIds = [id];
    }, 'Added polygon.')) {
      draftPolygon = [];
      host.draw();
    }
    return true;
  }

  function runVertex(world, previous) {
    const cellSize = host.getCellSize();
    let x = Math.round(world.x / cellSize), y = Math.round(world.y / cellSize);
    // Each leg runs along a row or a column, so the further axis wins.
    if (previous) {
      if (Math.abs(x - previous.x) >= Math.abs(y - previous.y)) y = previous.y;
      else x = previous.x;
    }
    return { x, y };
  }

  function commitRun() {
    if (!reference) return false;
    if (draftRun.length < 2) {
      host.setStatus('Need at least 2 vertices to finish a run.');
      return false;
    }
    const id = nextId('run');
    const run = { id, kind: $('author-run-kind').value, points: draftRun.map(point => ({ ...point })), thickness: Number($('author-run-thickness').value) };
    const errors = authoredRunErrors(run, id, AUTHORED_OBSTACLE_KINDS);
    if (errors.length) {
      host.setStatus(errors.join(' '));
      return false;
    }
    if (edit(() => {
      (fill().runs ??= []).push(run);
      selectedIds = [id];
    }, 'Added run.')) {
      draftRun = [];
      host.draw();
    }
    return true;
  }

  /** Enter run-edit mode on the one selected run, or leave it (#1736). */
  function toggleRunEdit() {
    if (runEditor.isActive()) return runEditor.exit();
    const sel = findSelected();
    if (sel?.kind !== 'run' || dragAction || boundaryPointer !== null) return false;
    const pointerOnCanvas = hoverWorld;
    if (tool !== 'select') setTool('select');
    // setTool clears the hover point, so read where the pointer is first.
    return runEditor.enter(sel.id, pointerOnCanvas);
  }

  function cancelRun() {
    draftRun = [];
    host.draw();
  }

  /** An emptied optional list leaves the document as an older one without it. */
  function dropEmptyRuns() {
    if (fill().runs && !fill().runs.length) delete fill().runs;
    if (fill().lights && !fill().lights.length) delete fill().lights;
  }

  function selectAll() {
    if (!reference) return false;
    setTool('select');
    const allIds = entries().map(entry => entry.id);
    setSelection(allIds);
    host.setStatus(allIds.length
      ? `Selected all ${allIds.length} ${allIds.length === 1 ? 'object' : 'objects'}.`
      : 'No objects to select.');
    return true;
  }

  function deleteSelected() {
    const selected = selectedEntries();
    if (!selected.length) return false;
    return edit(() => {
      const members = new Map(entries().map(({ id, item }) => [id, item]));
      for (const sel of selected) sel.list.splice(sel.list.indexOf(sel.item), 1);
      const remaining = new Map(entries().map(({ id, item }) => [item, id]));
      setGroups((fill().groups ?? [])
        .map(group => group.map(id => remaining.get(members.get(id))).filter(id => id !== undefined))
        .filter(group => group.length >= 2));
      dropEmptyRuns();
      selectedIds = [];
    // A deletion renumbers later loot and core sites, so it must not read as moving them.
    }, selected.length === 1 ? `Removed ${selected[0].title}.` : `Removed ${selected.length} objects.`, { placing: false });
  }

  function groupSelected() {
    if (!canGroup()) return false;
    const existing = selectedGroups();
    return edit(() => setGroups([...(fill().groups ?? []).filter(group => !existing.includes(group)), [...selectedIds]]),
      `Grouped ${selectedIds.length} objects.`);
  }

  function ungroupSelected() {
    const groups = selectedGroups();
    if (!groups.length) return false;
    return edit(() => setGroups(fill().groups.filter(group => !groups.includes(group))), 'Ungrouped selected objects.');
  }

  function copySelected(cut = false) {
    const items = selectedEntries().map(({ id, kind, item }) => ({ id, kind, item: structuredClone(item) }));
    if (!items.length) return false;
    const groups = structuredClone(selectedGroups());
    if (cut && !deleteSelected()) return false;
    clipboard = { items, groups };
    pasteCount = 0;
    if (!cut) host.setStatus(items.length === 1 ? 'Copied one object.' : `Copied ${items.length} objects.`);
    return true;
  }

  function appendCopy({ id, kind, item }, cellOffset, worldOffset) {
    const lists = { generated: 'elements', loot: 'loot', core: 'coreElements', placeable: 'placeables', polygon: 'polygons', run: 'runs', light: 'lights' };
    const list = fill()[lists[kind]] ??= [];
    const copy = structuredClone(item);
    if (typeof id === 'string') copy.id = nextId(kind);
    else if (kind === 'loot') delete copy.id;
    list.push(copy);
    const position = { generated: copy.element, loot: copy, core: copy }[kind];
    const delta = kind === 'placeable' || kind === 'run' ? cellOffset : worldOffset;
    translate({ kind, item: copy, position }, item, delta, delta);
    return kind === 'loot' ? list.length : kind === 'core' ? -list.length : copy.id;
  }

  function pasteObjects() {
    if (!clipboard) return false;
    const nextOffset = pasteCount + 1;
    const pasted = edit(() => {
      const ids = new Map();
      for (const entry of clipboard.items) {
        ids.set(entry.id, appendCopy(entry, nextOffset, nextOffset * reference.brief.cellSize));
      }
      setGroups([...(fill().groups ?? []), ...clipboard.groups.map(group => group.map(id => ids.get(id)))]);
      selectedIds = [...ids.values()];
    }, clipboard.items.length === 1 ? 'Pasted one object.' : `Pasted ${clipboard.items.length} objects.`);
    if (pasted) {
      pasteCount = nextOffset;
      if (tool !== 'select') setTool('select');
      else if (boundary.clearSelection()) { syncBoundaryControls(); host.draw(); }
    }
    return pasted;
  }

  function translate(sel, original, dx, dy) {
    if (sel.kind === 'light') {
      Object.assign(sel.item, moveLight(original, dx, dy));
      return;
    }
    if (sel.kind === 'polygon') {
      sel.item.points = original.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
      return;
    }
    if (sel.kind === 'run') {
      sel.item.points = original.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
      return;
    }
    const target = sel.position ?? sel.item.cell;
    const start = original.element ?? original.cell ?? original;
    target.x = start.x + dx;
    target.y = start.y + dy;
  }

  function duplicateSelected() {
    const sel = findSelected();
    if (!sel) return false;
    return edit(() => {
      selectedIds = [appendCopy(sel, 1, host.getCellSize() / 2)];
    }, `Duplicated ${sel.title}.`);
  }

  function rotateTool() {
    if (!reference) return false;
    if (tool === 'loot') {
      if (!lootKind) return false;
      lootTurn = (lootTurn + 1) % 4;
      syncToolUI();
      host.draw();
      return true;
    }
    const next = rotatePlaceableParams(PLACEABLES[toolPlaceableId], toolParams);
    if (!next) return false;
    toolParams = next;
    syncToolUI();
    host.draw();
    return true;
  }

  function rotationFor(sel) {
    if (sel?.kind === 'placeable') {
      const params = rotatePlaceableParams(PLACEABLES[sel.item.placeableId], sel.item.params);
      if (params) return () => { sel.item.params = params; };
    }
    if (sel?.kind === 'generated') {
      const rotated = rotateRegionElement(sel.item.element, 1, reference.brief.cellSize);
      if (rotated) return () => { sel.item.element = rotated; };
    }
    if (sel?.kind === 'loot' && sel.item.kind) {
      // A container turns about its site by a quarter turn clockwise; its footprint follows (#1798). Absent is 0.
      const turn = ((sel.item.turn ?? 0) + 1) % 4;
      return () => { if (turn) sel.item.turn = turn; else delete sel.item.turn; };
    }
    if (sel?.kind === 'light') return () => { Object.assign(sel.item, turnLight(sel.item)); };
    if (sel?.kind === 'polygon') {
      const { x, y, w, h } = bounds(selectionShapes(sel)[0]);
      const cx = x + w / 2, cy = y + h / 2;
      return () => { sel.item.points = sel.item.points.map(p => ({ x: cx - (p.y - cy), y: cy + (p.x - cx) })); };
    }
    if (sel?.kind === 'run') {
      // A quarter turn about the first point keeps every vertex on the grid and the path order, so gaps and pieces stay put.
      const { x, y } = sel.item.points[0];
      return () => { sel.item.points = sel.item.points.map(p => ({ x: x - (p.y - y), y: y + (p.x - x) })); };
    }
    return null;
  }

  function rotateSelected() {
    const sel = findSelected(), rotate = rotationFor(sel);
    if (!rotate) return false;
    edit(rotate, `Rotated ${sel.title}.`);
    return true;
  }

  function cancelPolygon() {
    draftPolygon = [];
    host.draw();
  }

  function selectedVertex(point) {
    const sel = findSelected();
    if (sel?.kind !== 'polygon' && sel?.kind !== 'light') return -1;
    return lightHandles(sel.item).findIndex(p => {
      const hit = host.project(p);
      return Math.hypot(point.x - hit.x, point.y - hit.y) <= 8;
    });
  }

  function hitEdge(points, point, closed = true) {
    let best = null;
    for (let i = 0; i < (closed ? points.length : points.length - 1); i++) {
      const start = points[i], end = points[(i + 1) % points.length];
      const a = host.project(start), b = host.project(end);
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const distance = Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
      if (distance <= 5 && (!best || distance < best.distance)) {
        best = { index: i, distance, t, point: { x: start.x + t * (end.x - start.x), y: start.y + t * (end.y - start.y) } };
      }
    }
    return best;
  }

  function hitObject(point, world) {
    const inside = (box) => world.x >= box.x && world.y >= box.y && world.x <= box.x + box.w && world.y <= box.y + box.h;
    const near = position => {
      const hit = host.project(position);
      return Math.hypot(point.x - hit.x, point.y - hit.y) <= 8;
    };
    return entries().reverse().find(sel => {
      if (sel.kind === 'light') return pointInPolygon(world, lightOutline(sel.item));
      if (sel.kind === 'polygon') {
        return pointInPolygon(world, sel.item.points) || hitEdge(sel.item.points, point);
      }
      if (sel.kind === 'placeable') return inside(placeableBox(sel.item, host.getCellSize()));
      if (sel.kind === 'run') {
        const cellSize = host.getCellSize();
        return hitEdge(sel.item.points.map(p => ({ x: p.x * cellSize, y: p.y * cellSize })), point, false);
      }
      if (sel.kind === 'loot') return contains(lootFootprint(sel.item), world.x, world.y) || near(sel.position);
      if (sel.kind !== 'generated') return near(sel.position);
      return generatedShapes(sel.item.element).some(shape => pointInPolygon(world, outline(shape)));
    });
  }

  function generatedShapes(element) {
    const { x, y, template } = element;
    const shapes = template.parts.flatMap(part => {
      if (part.part === 'obstacle') return [transform(part.shape, x, y)];
      if (part.part === 'gate') return [rect(x + part.x - part.w / 2, y + part.y - part.h / 2, part.w, part.h)];
      if (part.part === 'prop') return [circle(x + part.x, y + part.y, EXPLOSIVE_BARREL_BODY.radius)];
      return [];
    });
    return shapes.length ? shapes : [rect(x, y, template.w, template.h)];
  }

  function closeMenu(focusCanvas = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    if (focusCanvas) canvas.focus();
  }

  function objectActions(vertex = -1, edge = null) {
    const sel = findSelected();
    const selectionActions = [
      ...(canGroup() ? [['Group', groupSelected]] : []),
      ...(selectedGroups().length ? [['Ungroup', ungroupSelected]] : []),
      ['Cut', () => copySelected(true)],
      ['Copy', () => copySelected()],
      ...(clipboard ? [['Paste', pasteObjects]] : []),
    ];
    if (!sel) return [...selectionActions, ['Delete selected objects', deleteSelected]];
    const actions = [['Duplicate', duplicateSelected]];
    if (rotationFor(sel)) {
      actions.unshift(['Rotate', rotateSelected]);
    }
    if (vertex >= 0 && sel.item.points?.length > 3) {
      actions.unshift(['Delete vertex', () => edit(() => sel.item.points.splice(vertex, 1), 'Removed vertex.')]);
    }
    if (edge && edge.t > .02 && edge.t < .98) {
      actions.unshift(['Insert vertex', () => edit(() => sel.item.points.splice(edge.index + 1, 0, edge.point), 'Inserted vertex.')]);
    }
    actions.push(...selectionActions, ['Delete object', deleteSelected]);
    return actions;
  }

  function showMenu(event, actions) {
    menu.replaceChildren(...actions.map(([label, action]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('role', 'menuitem');
      button.addEventListener('click', () => { closeMenu(true); action(); });
      return button;
    }));
    menu.hidden = false;
    menu.style.left = `${Math.max(4, Math.min(event.clientX, innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(event.clientY, innerHeight - menu.offsetHeight - 4))}px`;
    menu.firstElementChild.focus();
  }

  menu.addEventListener('keydown', event => {
    const buttons = [...menu.children], index = buttons.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      buttons[(index + delta + buttons.length) % buttons.length].focus();
      event.preventDefault();
      event.stopPropagation();
    }
    if (event.key === 'Tab') closeMenu();
  });
  document.addEventListener('pointerdown', event => { if (!menu.contains(event.target)) closeMenu(); });

  for (const button of toolButtons) button.addEventListener('click', () => {
    setInspectorTab('tool');
    setTool(button.dataset.authorTool);
    canvas.focus();
  });
  for (const button of tabButtons) {
    button.addEventListener('click', () => setInspectorTab(button.dataset.inspectorTab));
    button.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const next = tabButtons[(tabButtons.indexOf(button) + (event.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length];
      setInspectorTab(next.dataset.inspectorTab);
      next.focus();
    });
  }
  $('author-undo').addEventListener('click', () => restoreHistory(undo, redo, 'Undid edit.'));
  $('author-redo').addEventListener('click', () => restoreHistory(redo, undo, 'Redid edit.'));

  // One undo step per text edit, with the latest text available to Save while focused.
  function noteInput(input, update) {
    let editingNote = false;
    input.addEventListener('blur', () => { editingNote = false; });
    input.addEventListener('input', () => {
      if (!reference) return;
      if (!editingNote) { remember(snapshot()); editingNote = true; }
      update(input.value);
    });
  }
  noteInput($('author-notes'), text => { reference.notes = text; });
  noteInput($('author-fill-note'), text => { fill().note = text; });
  noteInput($('author-item-note'), text => {
    const sel = findSelected();
    if (!sel) return;
    if (text) sel.item.note = text;
    else delete sel.item.note;
  });
  for (const button of modeButtons) button.addEventListener('click', () => { setMode(button.dataset.authorMode); canvas.focus(); });
  for (const choice of ['strong', 'weak']) $(`author-hint-${choice}`).addEventListener('click', () => { hintChoice = choice; syncBoundaryControls(); });
  $('author-toggle-hint-strength').addEventListener('click', boundary.toggleHintStrength);
  $('author-merge-portal').addEventListener('click', boundary.mergeTouching);
  $('author-fill-select').addEventListener('change', event => switchFill(Number(event.target.value)));
  $('author-fill-new').addEventListener('click', newFill);
  $('author-fill-duplicate').addEventListener('click', duplicateFill);
  $('author-fill-delete').addEventListener('click', deleteFill);
  $('author-fill-rename').addEventListener('click', renameFill);
  $('author-fill-name').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); renameFill(); } });
  $('author-rotate-tool').addEventListener('click', rotateTool);
  $('author-poly-snap').addEventListener('change', host.draw);
  $('author-poly-finish').addEventListener('click', commitPolygon);
  $('author-poly-cancel').addEventListener('click', cancelPolygon);
  $('author-light-tint').replaceChildren(...TINT_NAMES.map(name => new Option(name, name)));
  $('author-light-finish').addEventListener('click', commitPolygon);
  $('author-light-shape').addEventListener('change', () => { draftPolygon = []; syncToolUI(); host.draw(); });
  $('author-take-lights').addEventListener('click', takeLights);
  $('author-run-finish').addEventListener('click', commitRun);
  $('author-run-edit').addEventListener('click', () => { toggleRunEdit(); canvas.focus(); });
  $('author-run-cancel').addEventListener('click', cancelRun);
  $('author-finish-outline').addEventListener('click', boundary.finishOutline);
  $('author-cancel-outline').addEventListener('click', boundary.cancelOutline);
  $('author-delete-run').addEventListener('click', boundary.deleteSelected);
  function onSelectedFieldChange(field, change) {
    let focusedItem;
    field.addEventListener('focus', () => { focusedItem = findSelected(); });
    field.addEventListener('change', () => {
      if (!focusedItem || !entries().some(entry => entry.item === focusedItem.item)) {
        syncInspector();
        return;
      }
      change(focusedItem);
    });
  }
  for (const axis of ['x', 'y']) {
    for (const target of ['cell', 'generated']) {
      const field = $(`author-sel-${target}-${axis}`);
      onSelectedFieldChange(field, sel => {
        const position = target === 'cell' ? sel.item.cell : sel.position;
        const value = field.valueAsNumber;
        if (!position || !(target === 'cell' ? Number.isSafeInteger(value) : Number.isFinite(value))) {
          syncInspector();
          return;
        }
        if (position[axis] !== value) edit(() => { position[axis] = value; });
      });
    }
  }
  $('author-rotate-selected').addEventListener('click', rotateSelected);
  $('author-sel-poly-kind').addEventListener('change', event => {
    const sel = findSelected();
    if (sel?.kind === 'polygon') edit(() => { sel.item.kind = event.target.value; });
  });
  $('author-sel-run-kind').addEventListener('change', event => {
    const sel = findSelected();
    if (sel?.kind === 'run') editItem(sel.id, run => { run.kind = event.target.value; });
  });
  $('author-sel-run-thickness').addEventListener('change', event => {
    const sel = findSelected();
    if (sel?.kind === 'run') editItem(sel.id, run => { run.thickness = Number(event.target.value); });
  });
  $('author-sel-loot-kind').addEventListener('change', event => {
    const sel = findSelected();
    if (sel?.kind !== 'loot') return;
    edit(() => {
      if (event.target.value) sel.item.kind = event.target.value;
      else { delete sel.item.kind; delete sel.item.turn; }
    });
  });
  const lootTable = $('author-sel-loot-table');
  onSelectedFieldChange(lootTable, sel => {
    if (sel?.kind !== 'loot') return;
    const table = lootTable.value;
    if (!table.trim()) syncInspector();
    else if (sel.item.table !== table) edit(() => { sel.item.table = table; });
  });
  $('author-placement-rules').append(...PLACEMENT_RULES.map(({ key, label }) => {
    const row = document.createElement('label'), box = document.createElement('input');
    row.className = 'check';
    box.type = 'checkbox';
    box.id = `author-prevent-${key}`;
    box.checked = prevented[key];
    box.addEventListener('change', () => {
      prevented[key] = box.checked;
      savePreventedRules(globalThis.localStorage, prevented);
      host.setStatus(`${label.replace('Prevent', box.checked ? 'Preventing' : 'Allowing')}.`);
      host.draw();
    });
    row.append(box, ` ${label}`);
    return row;
  }));
  $('author-delete-selected').addEventListener('click', deleteSelected);
  $('author-group-selected').addEventListener('click', groupSelected);
  $('author-ungroup-selected').addEventListener('click', ungroupSelected);
  syncToolUI();

  return {
    isActive: () => !!reference,
    enterWalkMode() { closeMenu(); runEditor.exit(false); },
    isPointerEditing: () => !!dragAction || boundaryPointer !== null || runEditor.isDragging(),
    enter,
    clear() {
      closeMenu();
      runEditor.exit(false);
      reference = savedReference = null;
      selectedIds = [];
      draftPolygon = [];
      draftRun = [];
      dragAction = null;
      boundaryPointer = null;
      boundary.setTool(null);
      undo.length = redo.length = 0;
      $('author-objects-panel').hidden = true;
      $('author-panel').hidden = true;
      $('author-empty-canvas').hidden = false;
      syncHistory();
      syncToolUI();
    },
    getBodyProfile: () => reference?.bodyProfile ?? reference?.brief.bodyProfile ?? 'live',
    getWarnings: () => warnings,
    isDirty: () => !!reference && (JSON.stringify(reference) !== savedReference || draftPolygon.length > 0 || draftRun.length > 0 || boundary.isDrafting()),
    /** What the shared stand-in drawing needs from the editor: the highlighted ids, and a pause while objects are dragged. */
    standInState: () => ({ selected: new Set(selectedIds), hidden: !!dragAction && !dragAction.marquee }),
    /** Record exactly the document that was written, so a save taken mid-drag leaves the drag unsaved. */
    markSaved(saved = reference) { savedReference = JSON.stringify(saved); },
    debugState: () => reference ? { reference, fill: structuredClone(fill()), fillName: fill().name, mode, tool, selectedId: findSelected()?.id ?? null, selectedIds, warnings, draftCount: draftPolygon.length, draftRunCount: draftRun.length, runEditId: runEditor.id(), preventedRules: { ...prevented }, placementIssues: Object.fromEntries(placementFlags) } : null,
    /**
     * The committed document. While objects are dragged, `reference` holds unchecked preview geometry,
     * so a save then writes the snapshot from before the drag, which was validated (review 1473).
     */
    getDownloadPayload: () => reference ? {
      filename: `authored-${reference.brief.type}-${reference.brief.seed}.json`,
      data: dragAction?.before?.reference ?? reference,
      /** The fill whose portal check is the live one, so Save records a broken promise there. */
      fillName: (dragAction?.before?.reference ?? reference).fills[dragAction?.before?.fillIndex ?? fillIndex].name,
      draggingUnsaved: !!dragAction?.before,
    } : null,
    openMenu(event, point, world) {
      if (dragAction || boundaryPointer !== null || runEditor.isDragging()) return;
      if (runEditor.isActive()) {
        showMenu(event, runEditor.menuActions(world));
        return;
      }
      if (boundaryTools.has(tool)) {
        showMenu(event, [
          ...boundary.contextActions(world),
          ['Fit region', host.fitView],
        ]);
        return;
      }
      if (drafting() && draftPolygon.length) {
        showMenu(event, [
          ...(draftPolygon.length >= 3 ? [[tool === 'light' ? 'Finish light' : 'Finish polygon', commitPolygon]] : []),
          ['Remove last point', () => { draftPolygon.pop(); host.draw(); }],
          [tool === 'light' ? 'Cancel light' : 'Cancel polygon', cancelPolygon],
        ]);
        return;
      }
      const vertex = selectedVertex(point), hit = vertex < 0 ? hitObject(point, world) : findSelected();
      const runs = tool === 'select' ? boundary.runsAt(point) : [];
      const keepRun = !hit && runs.some(boundary.isSelectedRun);
      if (!keepRun && !selectedIds.includes(hit?.id)) select(hit?.id ?? null);
      const edge = vertex < 0 && (hit?.kind === 'polygon' || hit?.item.points && hit.kind === 'light') ? hitEdge(hit.item.points, point) : null;
      const runActions = runs.map(run => keepRun && boundary.isSelectedRun(run) ? ['Delete run', boundary.deleteSelected] : [
        `Select ${run.label}${runs.some(other => other !== run && other.field === run.field) ? ` ${run.name}` : ''}`,
        () => selectBoundaryRun(run),
      ]);
      showMenu(event, [...(hit ? objectActions(vertex, edge) : []), ...runActions,
        ...(keepRun && boundary.canMergeSelected() ? [['Merge with touching portal', boundary.mergeTouching]] : []),
        ...(!hit && clipboard && tool === 'select' ? [['Paste', pasteObjects]] : []),
        ...(!hit ? [['Fit region', host.fitView]] : [])]);
    },
    onPointerDown(event, point, world) {
      if (!reference || tool === 'hand') return false;
      if (dragAction || boundaryPointer !== null) return true;
      pointerWorld = world;
      refusal = null;
      if (runEditor.isActive()) {
        // A press on the run edits it; a press anywhere else leaves run-edit mode and acts as usual.
        if (runEditor.pointerDown(event, point, world)) {
          canvas.setPointerCapture(event.pointerId);
          return true;
        }
        runEditor.exit();
      }
      if (boundaryTools.has(tool)) {
        if (boundary.pointerDown(event, world)) {
          boundaryPointer = event.pointerId;
          canvas.setPointerCapture(event.pointerId);
        }
        return true;
      }
      const cellSize = host.getCellSize();
      if (tool === 'placeable') {
        const id = nextId('placeable');
        const cell = { x: Math.floor(world.x / cellSize), y: Math.floor(world.y / cellSize) };
        edit(() => {
          fill().placeables.push({ id, placeableId: toolPlaceableId, params: structuredClone(toolParams), cell });
          selectedIds = [id];
        }, `Placed ${placeableLabel(toolPlaceableId)}.`);
        return true;
      }
      if (tool === 'loot') {
        const site = lootSite(world, event.altKey);
        edit(() => {
          fill().loot ??= [];
          fill().loot.push(site);
          selectedIds = [fill().loot.length];
        }, 'Placed loot.');
        return true;
      }
      if (tool === 'run') {
        const vertex = runVertex(world, draftRun[draftRun.length - 1]);
        const prev = draftRun[draftRun.length - 1];
        if (!prev || vertex.x !== prev.x || vertex.y !== prev.y) {
          draftRun.push(vertex);
          host.draw();
        }
        return true;
      }
      if (drafting()) {
        if (draftPolygon.length >= 3) {
          const first = host.project(draftPolygon[0]);
          if (Math.hypot(point.x - first.x, point.y - first.y) <= 10) {
            commitPolygon();
            return true;
          }
        }
        const vertex = snapWorld(world, cellSize, $('author-poly-snap').value, event.altKey);
        const prev = draftPolygon[draftPolygon.length - 1];
        if (!prev || vertex.x !== prev.x || vertex.y !== prev.y) {
          draftPolygon.push(vertex);
          // Two points are the whole of a box or a lamp, so a refused one starts again.
          if (tool === 'light' && $('author-light-shape').value !== 'area' && draftPolygon.length === 2 && !commitLight()) draftPolygon = [];
          host.draw();
        }
        return true;
      }

      const vertex = event.shiftKey ? -1 : selectedVertex(point);
      const sel = vertex >= 0 ? findSelected() : hitObject(point, world);
      if (sel && event.shiftKey) {
        select(sel.id, true);
        return true;
      }
      if (sel) {
        setInspectorTab('tool');
        if (!selectedIds.includes(sel.id)) select(sel.id);
        dragAction = {
          vertex, startWorld: world, pointerId: event.pointerId, before: snapshot(),
          items: selectedEntries().map(entry => ({ entry, original: structuredClone(entry.item) })),
        };
      } else {
        dragAction = {
          marquee: true, startWorld: world, endWorld: world, shift: event.shiftKey,
          pointerId: event.pointerId, startScreen: point,
        };
      }
      canvas.setPointerCapture(event.pointerId);
      return true;
    },
    onPointerMove(event, world) {
      if (!reference) return;
      if (boundaryTools.has(tool)) {
        boundary.pointerMove(event, world);
        return;
      }
      // The hover point follows the pointer in run-edit mode too, so it is current whenever the mode starts or ends.
      hoverWorld = world;
      if (runEditor.isActive()) {
        if (runEditor.pointerMove(event, host.project(world), world)) host.draw();
        return;
      }
      hoverWorld = world;
      hoverAlt = event.altKey;
      const cellSize = host.getCellSize(), snap = $('author-poly-snap').value;
      pointerWorld = world;
      // A refusal stays beside the pointer until it moves a cell away.
      const hadRefusal = !!refusal;
      if (refusal && Math.hypot(world.x - refusal.world.x, world.y - refusal.world.y) > cellSize) refusal = null;
      if (hadRefusal && !refusal && !dragAction) host.draw();
      if (dragAction?.pointerId === event.pointerId) {
        const { marquee, items, vertex, startWorld } = dragAction;
        if (marquee) {
          dragAction.endWorld = world;
        } else if (vertex >= 0) {
          const { entry, original } = items[0];
          const point = lightHandles(original)[vertex];
          const to = snapWorld({ x: point.x + world.x - startWorld.x, y: point.y + world.y - startWorld.y }, cellSize, snap, event.altKey);
          Object.assign(entry.item, moveLightHandle(original, vertex, to));
        } else {
          const grid = items.some(({ entry }) => entry.kind === 'placeable' || entry.kind === 'run');
          const delta = snapWorld({ x: world.x - startWorld.x, y: world.y - startWorld.y },
            cellSize, grid ? 'cell' : snap, !grid && event.altKey);
          for (const { entry, original } of items) {
            const unit = entry.kind === 'placeable' || entry.kind === 'run' ? cellSize : 1;
            translate(entry, original, delta.x / unit, delta.y / unit);
          }
        }
        host.draw();
      } else if (tool === 'placeable' || tool === 'loot' || tool === 'run' || draftPolygon.length) host.draw();
    },
    onPointerUp(event, cancelled, world) {
      if (boundaryPointer === event.pointerId) {
        boundaryPointer = null;
        boundary.pointerUp(event, world, cancelled);
        return;
      }
      if (runEditor.pointerUp(event, cancelled)) return;
      if (dragAction?.pointerId !== event.pointerId) return;
      if (world) pointerWorld = world;
      const { before, items, marquee, startWorld, endWorld, shift, startScreen } = dragAction;
      dragAction = null;
      if (marquee) {
        if (!cancelled) {
          const endScreen = host.project(endWorld);
          const dragged = Math.hypot(endScreen.x - startScreen.x, endScreen.y - startScreen.y) >= 4;
          const ids = new Set(shift ? selectedIds : []);
          if (dragged) {
            const left = Math.min(startWorld.x, endWorld.x), top = Math.min(startWorld.y, endWorld.y);
            const right = Math.max(startWorld.x, endWorld.x), bottom = Math.max(startWorld.y, endWorld.y);
            for (const entry of entries()) {
              if (selectionShapes(entry).map(bounds).some(box =>
                box.x <= right && box.x + box.w >= left && box.y <= bottom && box.y + box.h >= top)) ids.add(entry.id);
            }
          }
          if (dragged || !shift) setSelection([...ids]);
        }
        host.draw();
        return;
      }
      if (!items.some(({ entry, original }) => JSON.stringify(original) !== JSON.stringify(entry.item))) return;
      if (cancelled) {
        reference = before.reference;
        host.draw();
        return;
      }
      try {
        assertSaveable();
        assertPlacement(before);
      } catch (error) {
        ({ reference, fillIndex, selectedIds } = before);
        syncInspector();
        showRefusal(error);
        host.setStatus(`${error instanceof PlacementRefused ? 'Placement' : 'Edit'} refused. ${error.message}`);
        host.draw();
        return;
      }
      refusal = null;
      remember(before);
      compileAndRender(items.length === 1 ? `Moved ${items[0].entry.title}.` : `Moved ${items.length} objects.`);
    },
    onPointerLeave() {
      runEditor.pointerLeave();
      hoverWorld = null;
      boundary.pointerLeave();
      if (reference) host.draw();
    },
    onDoubleClick() {
      // Inside run-edit mode each click of a double-click has already acted.
      if (runEditor.isActive()) return true;
      return (drafting() && draftPolygon.length >= 3 && commitPolygon())
        || (tool === 'run' && draftRun.length >= 2 && commitRun())
        || (tool === 'select' && findSelected()?.kind === 'run' && toggleRunEdit());
    },
    onKeyDown(event) {
      if (!reference) return false;
      if (!menu.hidden && event.code === 'Escape') { closeMenu(true); return true; }
      if (!menu.hidden || dragAction || boundaryPointer !== null || runEditor.isDragging()) return false;
      if (event.ctrlKey || event.metaKey) {
        if (event.altKey) return false;
        if (event.code === 'KeyZ') {
          if (event.shiftKey) restoreHistory(redo, undo, 'Redid edit.');
          else if (draftPolygon.length) { draftPolygon.pop(); host.draw(); }
          else if (draftRun.length) { draftRun.pop(); host.draw(); }
          else if (!boundary.undoDraft()) restoreHistory(undo, redo, 'Undid edit.');
          return true;
        }
        if (event.code === 'KeyY') { restoreHistory(redo, undo, 'Redid edit.'); return true; }
        // Objects belong to the fill: select-all, clipboard and groups work only in Fill mode.
        if (mode === 'brief') return false;
        if (event.code === 'KeyA' && !event.shiftKey && event.target === canvas) return selectAll();
        if (event.code === 'KeyD' && findSelected()) return duplicateSelected();
        if (event.code === 'KeyX' && !event.shiftKey) return copySelected(true);
        if (event.code === 'KeyC' && !event.shiftKey) return copySelected();
        if (event.code === 'KeyV' && !event.shiftKey) return pasteObjects();
        if (event.code === 'KeyG') return event.shiftKey ? ungroupSelected() : groupSelected();
        return false;
      }
      const deleteKey = event.key === 'Delete' || ['Delete', 'NumpadDelete', 'Backspace'].includes(event.code);
      if (runEditor.isActive()) {
        if (event.code === 'Escape' || (event.code === 'KeyE' && !event.altKey)) return runEditor.exit();
        // Delete removes the gap or piece under the pointer, never the run being edited.
        if (deleteKey) return runEditor.deleteHovered();
      } else if (event.code === 'KeyE' && !event.altKey && !event.repeat && findSelected()?.kind === 'run') return toggleRunEdit();
      if (boundary.keyDown(event, deleteKey)) return true;
      if (event.code === 'Escape') {
        if (draftPolygon.length) cancelPolygon();
        else if (draftRun.length) cancelRun();
        else if (tool !== (mode === 'brief' ? 'footprint' : 'select')) setTool(mode === 'brief' ? 'footprint' : 'select');
        else if (mode === 'fill' && selectedIds.length) select(null);
        else return false;
        return true;
      }
      if (draftPolygon.length) {
        if (event.code === 'Enter' && event.target === canvas) return commitPolygon();
        if (deleteKey) {
          draftPolygon.pop();
          host.draw();
          return true;
        }
      }
      if (draftRun.length) {
        if (event.code === 'Enter' && event.target === canvas) return commitRun();
        if (deleteKey) {
          draftRun.pop();
          host.draw();
          return true;
        }
      }
      if (deleteKey && selectedIds.length) return deleteSelected();
      if (event.code === 'KeyR' && !event.altKey && !event.repeat) return tool === 'placeable' || tool === 'loot' ? rotateTool() : rotateSelected();
      const nextTool = {
        KeyA: 'select', KeyV: 'select', KeyS: 'placeable', KeyP: 'placeable', KeyD: 'polygon', KeyG: 'polygon', KeyF: 'run', KeyU: 'light',
        KeyW: 'footprint', KeyB: 'outline', KeyO: 'portal', KeyT: 'passable', KeyI: 'hint', KeyL: 'loot', KeyH: 'hand', KeyQ: 'relinquish',
      }[event.code];
      if (nextTool && !event.altKey) { setTool(nextTool); return true; }
      return false;
    },
    drawLoot(ctx) {
      if (!reference) return;
      for (const site of fill().loot ?? []) drawLootSite(ctx, site, host.project);
    },
    /** Draw the editor's overlay. Returns what the draw shows that the reference doesn't: the draft's points. */
    drawOverlay(ctx) {
      if (!reference) return { draftPoints: 0 };
      const cellSize = host.getCellSize();

      boundary.render(ctx, { dimRelinquished: mode === 'brief' });
      const blocked = tool === 'placeable' || tool === 'loot' ? previewRefusal() : null;
      const movingLoot = new Set(dragAction?.items?.filter(({ entry }) => entry.kind === 'loot').map(({ entry }) => entry.id));
      for (const [i, site] of (fill().loot ?? []).entries()) {
        drawLootSite(ctx, site, host.project, { selected: selectedIds.includes(i + 1), alpha: movingLoot.has(i + 1) ? 0.85 : 1 });
      }
      if (tool === 'loot' && hoverWorld) {
        drawLootSite(ctx, lootSite(hoverWorld, hoverAlt), host.project, { alpha: 0.5, refused: !!blocked });
      }

      // While dragged, runs follow the pointer as raw paths; the compiled stand-ins return on drop.
      if (dragAction && !dragAction.marquee) {
        ctx.save();
        ctx.strokeStyle = chrome('warning');
        ctx.lineWidth = 2;
        for (const run of fill().runs ?? []) {
          if (!selectedIds.includes(run.id)) continue;
          ctx.beginPath();
          run.points.forEach((p, i) => {
            const q = host.project({ x: p.x * cellSize, y: p.y * cellSize });
            i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
          });
          ctx.stroke();
        }
        ctx.restore();
      }

      // Each light's outline, and the handles of the one selected. The Light overlay draws the light itself.
      for (const light of fill().lights ?? []) {
        const chosen = selectedIds.includes(light.id);
        ctx.save();
        ctx.strokeStyle = chosen ? chrome('warning') : chrome('info');
        ctx.lineWidth = chosen ? 2.5 : 1.5;
        if (!chosen) ctx.setLineDash([2, 5]);
        drawWorldShape(ctx, { kind: 'polygon', x: 0, y: 0, points: lightOutline(light) }, host.project);
        ctx.stroke();
        ctx.setLineDash([]);
        if (chosen && selectedIds.length === 1) for (const handle of lightHandles(light)) {
          const p = host.project(handle);
          ctx.fillStyle = chrome('warning');
          ctx.fillRect(p.x - 4, p.y - 4, 8, 8);
        }
        ctx.restore();
      }

      // Raw authored polygon outlines so users see their un-decomposed shape.
      for (const poly of fill().polygons) {
        const isSel = selectedIds.includes(poly.id);
        ctx.save();
        ctx.beginPath();
        poly.points.forEach((p, i) => {
          const q = host.project(p);
          i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
        });
        ctx.closePath();
        ctx.strokeStyle = isSel ? chrome('warning') : chrome('success');
        ctx.lineWidth = isSel ? 2.5 : 1.5;
        if (!isSel) ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.restore();
        if (isSel && selectedIds.length === 1) {
          for (const pt of poly.points) {
            const p = host.project(pt);
            ctx.fillStyle = chrome('warning');
            ctx.fillRect(p.x - 4, p.y - 4, 8, 8);
            ctx.strokeStyle = chrome('bg');
            ctx.lineWidth = 1;
            ctx.strokeRect(p.x - 4, p.y - 4, 8, 8);
          }
        }
      }

      // Objects that break a placement rule, allowed or not, stay flagged until the geometry changes.
      const flagged = [];
      if (!dragAction || dragAction.marquee) {
        const byId = new Map(shownObjects.map(object => [object.id, object]));
        ctx.save();
        ctx.strokeStyle = REFUSED_COLOR;
        ctx.fillStyle = REFUSED_COLOR;
        ctx.lineWidth = 2;
        ctx.font = `bold 11px ${chrome('font')}`;
        ctx.textAlign = 'left';
        for (const [id, issues] of placementFlags) {
          const shapes = byId.get(id)?.outline;
          if (!shapes?.length) continue;
          const rules = issues.map(issue => issue.rule);
          flagged.push({ id, rules });
          ctx.setLineDash([3, 3]);
          for (const shape of shapes) {
            drawWorldShape(ctx, shape, host.project);
            ctx.stroke();
          }
          ctx.setLineDash([]);
          const box = shapes.map(bounds).reduce((a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }));
          const at = host.project(box);
          ctx.fillText(`\u26a0 ${rules.map(rule => PLACEMENT_RULES.find(each => each.key === rule).short).join(' \u00b7 ')}`, at.x, at.y - 4);
        }
        ctx.restore();
      }

      // Selected placeable body and clear-demand boxes.
      const sel = findSelected();
      if (sel?.kind === 'placeable') {
        const box = placeableBox(sel.item, cellSize);
        if (box.placed) {
          const shapes = demandShapes(box.placed.demand, sel.item.cell.x, sel.item.cell.y, cellSize);
          shapes.forEach((shape, idx) => {
            ctx.save();
            drawWorldShape(ctx, shape, host.project);
            ctx.strokeStyle = idx === 0 ? chrome('warning') : chrome('info');
            ctx.lineWidth = idx === 0 ? 2 : 1.5;
            if (idx > 0) ctx.setLineDash([4, 4]);
            ctx.stroke();
            ctx.restore();
          });
        } else {
          const tl = host.project({ x: box.x, y: box.y }), br = host.project({ x: box.x + box.w, y: box.y + box.h });
          ctx.strokeStyle = chrome('warning');
          ctx.lineWidth = 2;
          ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
        }
      }

      if (sel?.position && sel.kind !== 'loot') {
        ctx.save();
        ctx.strokeStyle = chrome('warning');
        ctx.lineWidth = 2;
        if (sel.kind === 'generated') {
          for (const shape of generatedShapes(sel.item.element)) {
            if (dragAction) ctx.fillStyle = `color-mix(in srgb, ${chrome('warning')} 45%, transparent)`;
            drawWorldShape(ctx, shape, host.project);
            if (dragAction) ctx.fill();
            ctx.stroke();
          }
        } else {
          const p = host.project(sel.position);
          ctx.strokeRect(p.x - 9, p.y - 9, 18, 18);
        }
        ctx.restore();
      }

      if (selectedIds.length > 1) {
        ctx.save();
        ctx.strokeStyle = chrome('warning');
        ctx.lineWidth = 2;
        for (const entry of selectedEntries()) {
          if (entry.kind === 'polygon' || entry.kind === 'loot' || entry.kind === 'light') continue;
          for (const shape of selectionShapes(entry)) {
            drawWorldShape(ctx, shape, host.project);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      if (dragAction?.marquee) {
        const a = host.project(dragAction.startWorld), b = host.project(dragAction.endWorld);
        ctx.save();
        ctx.fillStyle = `color-mix(in srgb, ${chrome('info')} 17%, transparent)`;
        ctx.strokeStyle = chrome('info');
        ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
        ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
        ctx.restore();
      }

      // Placeable ghost preview on hover.
      if (tool === 'placeable' && hoverWorld) {
        const cell = { x: Math.floor(hoverWorld.x / cellSize), y: Math.floor(hoverWorld.y / cellSize) };
        try {
          const placed = buildPlaceable(toolPlaceableId, toolParams, cellSize);
          if (!('refused' in placed)) {
            ctx.save();
            ctx.globalAlpha = 0.45;
            for (const el of placed.elements) {
              for (const part of el.template.parts) {
                if (part.part === 'obstacle') {
                  drawWorldShape(ctx, transform(part.shape, cell.x * cellSize + el.x, cell.y * cellSize + el.y), host.project);
                  ctx.fillStyle = blocked ? REFUSED_COLOR : chrome('accent');
                  ctx.fill();
                } else if (part.part === 'prop') {
                  drawWorldShape(ctx, circle(cell.x * cellSize + el.x + part.x, cell.y * cellSize + el.y + part.y, EXPLOSIVE_BARREL_BODY.radius), host.project);
                  ctx.fillStyle = blocked ? REFUSED_COLOR : chrome('warning');
                  ctx.fill();
                }
              }
            }
            demandShapes(placed.demand, cell.x, cell.y, cellSize).forEach((shape, idx) => {
              drawWorldShape(ctx, shape, host.project);
              ctx.strokeStyle = blocked ? REFUSED_COLOR : idx === 0 ? chrome('accent') : chrome('info');
              ctx.lineWidth = 1.5;
              if (idx > 0) ctx.setLineDash([4, 4]);
              ctx.stroke();
            });
            ctx.restore();
          }
        } catch { /* ignore invalid hover preview */ }
      }

      // In-progress run draft: grid vertices, with the next leg following the pointer.
      if (tool === 'run' && (draftRun.length || hoverWorld)) {
        const path = draftRun.map(p => ({ x: p.x * cellSize, y: p.y * cellSize }));
        const next = hoverWorld ? runVertex(hoverWorld, draftRun[draftRun.length - 1]) : null;
        ctx.save();
        ctx.strokeStyle = chrome('accent');
        ctx.fillStyle = chrome('accent');
        ctx.lineWidth = 2;
        if (path.length) {
          ctx.beginPath();
          path.forEach((pt, i) => {
            const p = host.project(pt);
            i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
          });
          if (next) {
            const hp = host.project({ x: next.x * cellSize, y: next.y * cellSize });
            ctx.lineTo(hp.x, hp.y);
          }
          ctx.stroke();
          for (const pt of path) {
            const p = host.project(pt);
            ctx.beginPath();
            ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        if (next) {
          const hp = host.project({ x: next.x * cellSize, y: next.y * cellSize });
          ctx.globalAlpha = 0.6;
          ctx.beginPath();
          ctx.arc(hp.x, hp.y, 5, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // In-progress polygon draft.
      if (drafting() && draftPolygon.length) {
        ctx.save();
        ctx.beginPath();
        draftPolygon.forEach((pt, i) => {
          const p = host.project(pt);
          i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
        });
        if (hoverWorld) {
          const snapped = snapWorld(hoverWorld, cellSize, $('author-poly-snap').value, hoverAlt);
          const hp = host.project(snapped);
          ctx.lineTo(hp.x, hp.y);
        }
        ctx.strokeStyle = chrome('accent');
        ctx.lineWidth = 2;
        ctx.stroke();
        draftPolygon.forEach((pt, i) => {
          const p = host.project(pt);
          ctx.fillStyle = i === 0 && draftPolygon.length >= 3 ? chrome('warning') : chrome('accent');
          ctx.beginPath();
          ctx.arc(p.x, p.y, i === 0 ? 5 : 3.5, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.restore();
      }
      // Run-edit mode draws over everything else, which it dims.
      const runEdit = runEditor.render(ctx);
      // Why a placement is or was refused, beside the pointer.
      const note = blocked && hoverWorld ? { world: hoverWorld, text: blocked } : refusal;
      if (note) drawCursorNote(ctx, host.project(note.world), note.text);
      return { draftPoints: drafting() ? draftPolygon.length : 0, placementFlags: flagged, placementNote: note?.text ?? null, runEdit };
    },
  };
}
