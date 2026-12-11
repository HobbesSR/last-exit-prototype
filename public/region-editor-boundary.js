import { briefShapeErrors } from '/map/micro/brief-validation.ts';
import { LIMITS, checkedMargins, checkedRegionCells } from '/map/micro/limits.ts';
import { applyClearConstraints, withClearMargins } from '/map/kernel/margins.ts';
import { MIN_PORTAL_LENGTH } from '/map/kernel/scale.ts';
import { hintStrength, perimeterHints } from '/map/micro/hints.ts';

const key = ({ x, y }) => `${x},${y}`;
const cellAt = (world, size) => ({ x: Math.floor(world.x / size), y: Math.floor(world.y / size) });
const segmentKey = (run, i) => run.axis === 'h' ? `h:${run.x + i},${run.y}` : `v:${run.x},${run.y + i}`;
const runTypes = [
  { field: 'portals', label: 'portal', color: '#48e5bb' },
  { field: 'hints', label: 'hint', color: '#f2ad52' },
  { field: 'internalGuaranteed', label: 'passable run', color: '#60b9ff' },
];

/** What a run is called to the author: a hint says its strength. */
const runLabel = (field, run) => field === 'hints' && run
  ? `${hintStrength(run)} hint` : runTypes.find(type => type.field === field)?.label;

/** The relinquished-cell hatch, one tile cached per colour. */
let hatch = null;
function hatchPattern(ctx) {
  if (!hatch) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 8;
    const t = tile.getContext('2d');
    t.strokeStyle = '#d7b8ff';
    t.lineWidth = 1.2;
    t.beginPath();
    t.moveTo(-1, 9); t.lineTo(9, -1);
    t.moveTo(-1, 1); t.lineTo(1, -1);
    t.moveTo(7, 9); t.lineTo(9, 7);
    t.stroke();
    hatch = tile;
  }
  return ctx.createPattern(hatch, 'repeat');
}

function side(owned, axis, x, y) {
  const before = owned.has(axis === 'h' ? `${x},${y - 1}` : `${x - 1},${y}`);
  const after = owned.has(`${x},${y}`);
  return before && after ? 2 : before ? -1 : after ? 1 : 0;
}

function nearestSegment(brief, world, internal) {
  const owned = new Set(brief.cells.map(key)), size = brief.cellSize;
  const x = world.x / size, y = world.y / size;
  const candidates = [
    { axis: 'h', x: Math.floor(x) || 0, y: Math.round(y) || 0, distance: Math.abs(y - Math.round(y)) },
    { axis: 'v', x: Math.round(x) || 0, y: Math.floor(y) || 0, distance: Math.abs(x - Math.round(x)) },
  ];
  return candidates.filter(c => c.distance <= 0.42
    && (internal ? side(owned, c.axis, c.x, c.y) === 2 : Math.abs(side(owned, c.axis, c.x, c.y)) === 1))
    .sort((a, b) => a.distance - b.distance)[0] ?? null;
}

function runBetween(brief, start, world, internal) {
  const owned = new Set(brief.cells.map(key)), size = brief.cellSize;
  const origin = start.axis === 'h' ? start.x : start.y;
  const end = Math.floor((start.axis === 'h' ? world.x : world.y) / size);
  const direction = end < origin ? -1 : 1, expected = side(owned, start.axis, start.x, start.y);
  let last = origin;
  for (let n = origin + direction; direction > 0 ? n <= end : n >= end; n += direction) {
    if (Math.abs(n - origin) >= LIMITS.run) break;
    const x = start.axis === 'h' ? n : start.x, y = start.axis === 'v' ? n : start.y;
    if (side(owned, start.axis, x, y) !== expected || (internal && expected !== 2)) break;
    last = n;
  }
  return { axis: start.axis, x: start.axis === 'h' ? Math.min(origin, last) : start.x,
    y: start.axis === 'v' ? Math.min(origin, last) : start.y, length: Math.abs(last - origin) + 1 };
}

function localMargins({ cells, portals, internalGuaranteed }) {
  return withClearMargins({ cells, portals, internalGuaranteed }).clearCells;
}

function rebuildConstraints(brief, previous) {
  if (previous.fillCells === undefined && previous.clearCells === undefined) return;
  // Imported briefs carry the union of local margins and inherited clearance.
  // Keep inherited cells outside the old local footprint, then derive the new footprint.
  const oldLocal = new Set(localMargins(previous).map(key));
  const oldFill = previous.fillCells && new Set(previous.fillCells.map(key));
  const inherited = [...(previous.clearCells ?? []), ...(oldFill ? previous.cells.filter(c => !oldFill.has(key(c))) : [])]
    .filter(c => !oldLocal.has(key(c)));
  Object.assign(brief, applyClearConstraints(brief.cells, localMargins(brief), inherited));
}

function validInternal(brief) {
  const owned = new Set(brief.cells.map(key));
  return (brief.internalGuaranteed ?? []).every(run => Array.from({ length: run.length }, (_, i) =>
    side(owned, run.axis, run.x + (run.axis === 'h' ? i : 0), run.y + (run.axis === 'v' ? i : 0)) === 2).every(Boolean));
}

/** The stroke for a portal that fails the portal promise, shared with the lab's own portal drawing. */
export const FAILED_PORTAL = '#ff5a4a';

/**
 * The portal touching `index` end to end on the same line and side, or -1. Portals that meet stay two
 * portals until the author merges them (20.5).
 */
function touchingPortal(brief, index) {
  const run = brief.portals?.[index];
  if (!run) return -1;
  const owned = new Set(brief.cells.map(key));
  const line = r => r.axis === 'h' ? r.y : r.x, start = r => r.axis === 'h' ? r.x : r.y;
  const inward = side(owned, run.axis, run.x, run.y);
  return brief.portals.findIndex((other, i) => i !== index && other.axis === run.axis && line(other) === line(run)
    && (start(other) + other.length === start(run) || start(run) + run.length === start(other))
    && side(owned, other.axis, other.x, other.y) === inward);
}

export function createBoundaryEditor({ getBrief, updateBrief, draw, project, setStatus, canvas, failingPortals = () => new Set(),
  getRelinquished = () => [], updateRelinquished = () => false, getHintStrength = () => 'weak' }) {
  let tool = null, drag = null, outline = [], hover = null, selected = null;
  const redraw = () => draw();
  const draggedRun = (start, end) => Math.hypot(start.clientX - end.clientX, start.clientY - end.clientY) >= 4;
  const endpoints = (run, size) => [
    project({ x: run.x * size, y: run.y * size }),
    project({ x: (run.x + (run.axis === 'h' ? run.length : 0)) * size,
      y: (run.y + (run.axis === 'v' ? run.length : 0)) * size }),
  ];
  const selectRun = ({ field, index, label }) => {
    const run = getBrief()?.[field]?.[index];
    if (!run) return;
    selected = { field, index, run: JSON.stringify(run) };
    setStatus(`Selected ${label}. Press Delete to remove it.`);
    redraw();
  };
  /** Select the run of `field` in `brief` that holds this segment, as edits may split or merge runs. */
  const reselect = (field, brief, segment) => {
    const index = (brief[field] ?? []).findIndex(run => Array.from({ length: run.length }, (_, i) => segmentKey(run, i)).includes(segment));
    selected = index < 0 ? null : { field, index, run: JSON.stringify(brief[field][index]) };
  };
  const clearSelection = () => {
    const changed = selected !== null;
    selected = null;
    return changed;
  };
  const commit = (next, message) => {
    try {
      checkedRegionCells(next.cells);
      checkedMargins(next);
      // Every perimeter segment stays a portal or a hint: exposed or vacated segments become weak hints (#1733).
      const hints = perimeterHints(next);
      if (hints.length) next.hints = hints; else delete next.hints;
      const errors = briefShapeErrors(next);
      if (!validInternal(next)) errors.push('An internal passable run would leave the footprint.');
      if (errors.length) throw new Error(errors[0]);
      if (updateBrief(next, message) === false) { redraw(); return false; }
      redraw();
      return true;
    } catch (error) {
      setStatus(`Edit refused. ${error.message}`);
      redraw();
      return false;
    }
  };
  const changeCells = cells => {
    const original = getBrief(), next = structuredClone(original), owned = new Set(cells.map(key));
    if (owned.size === original.cells.length && original.cells.every(cell => owned.has(key(cell)))) {
      redraw();
      return true;
    }
    next.cells = cells;
    next.zones = next.zones.map(zone => ({ ...zone, cells: zone.cells.filter(c => owned.has(key(c))) }));
    const old = new Set(original.cells.map(key));
    const added = cells.filter(c => !old.has(key(c)));
    if (added.length && !next.zones.length) {
      setStatus('Edit refused. The brief needs a zone for new cells.');
      return false;
    }
    if (added.length) next.zones[0].cells.push(...added);
    rebuildConstraints(next, original);
    return commit(next, `Updated footprint to ${cells.length} cells.`);
  };
  const paint = world => {
    const cell = cellAt(world, getBrief().cellSize), previous = drag.last ?? cell;
    const steps = Math.max(Math.abs(cell.x - previous.x), Math.abs(cell.y - previous.y));
    for (let i = 0; i <= steps; i++) {
      const point = steps ? { x: Math.round(previous.x + (cell.x - previous.x) * i / steps), y: Math.round(previous.y + (cell.y - previous.y) * i / steps) } : cell;
      if (drag.erase) drag.cells.delete(key(point));
      else if (!drag.relinquish || drag.owned.has(key(point))) drag.cells.set(key(point), point);
    }
    drag.last = cell;
    redraw();
  };
  const finishOutline = () => {
    if (outline.length < 3) { setStatus('Add at least three outline points.'); return; }
    const xs = outline.map(p => p.x), ys = outline.map(p => p.y);
    const minX = Math.floor(Math.min(...xs)), maxX = Math.ceil(Math.max(...xs));
    const minY = Math.floor(Math.min(...ys)), maxY = Math.ceil(Math.max(...ys));
    if (maxX - minX > LIMITS.regionSpan || maxY - minY > LIMITS.regionSpan
      || (maxX - minX) * (maxY - minY) > LIMITS.regionCells) {
      setStatus('Outline exceeds the region size limit.'); return;
    }
    const cells = [];
    for (let y = minY; y < maxY; y++) for (let x = minX; x < maxX; x++) {
      let inside = false;
      for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
        const a = outline[i], b = outline[j];
        if ((a.y > y + 0.5) !== (b.y > y + 0.5) && x + 0.5 < (b.x - a.x) * (y + 0.5 - a.y) / (b.y - a.y) + a.x) inside = !inside;
      }
      if (inside) cells.push({ x, y });
    }
    if (changeCells(cells)) { outline = []; redraw(); }
  };
  const appendOutlinePoint = world => {
    const size = getBrief().cellSize;
    const point = { x: Math.round(world.x / size) || 0, y: Math.round(world.y / size) || 0 };
    const last = outline.at(-1);
    if (!last || point.x !== last.x || point.y !== last.y) outline.push(point);
  };
  const cancelOutline = () => { outline = []; redraw(); };
  const deleteSelected = () => {
    if (!selected) return false;
    const original = getBrief(), next = structuredClone(original);
    if (JSON.stringify(next[selected.field]?.[selected.index]) !== selected.run) {
      selected = null;
      setStatus('The selected run has changed. Select it again before deleting.');
      redraw();
      return true;
    }
    if (selected.field === 'hints' && hintStrength(next.hints[selected.index]) === 'weak') {
      setStatus('A weak hint is the least a perimeter segment can be. Paint a portal over it to change it.');
      return true;
    }
    next[selected.field].splice(selected.index, 1);
    rebuildConstraints(next, original);
    // A removed strong hint leaves its segments weak; a removed portal leaves them weak hints.
    if (commit(next, selected.field === 'hints' ? 'Made the hint weak.' : 'Removed selected run.')) { selected = null; redraw(); }
    return true;
  };
  const canMerge = () => selected?.field === 'portals' && touchingPortal(getBrief(), selected.index) >= 0;
  /** Flip the selected hint between strong and weak, as one undoable edit. */
  function toggleHintStrength() {
    if (selected?.field !== 'hints') return false;
    const original = getBrief(), next = structuredClone(original), hint = next.hints?.[selected.index];
    if (!hint || JSON.stringify(original.hints[selected.index]) !== selected.run) {
      selected = null;
      setStatus('The selected hint has changed. Select it again first.');
      redraw();
      return true;
    }
    hint.strength = hintStrength(hint) === 'strong' ? 'weak' : 'strong';
    // The hints are redrawn as maximal runs, so the toggled one may merge with a neighbour.
    if (commit(next, `Made the hint ${hint.strength}.`)) { reselect('hints', next, segmentKey(hint, 0)); redraw(); }
    return true;
  }
  /** Replace the selected portal and the one it touches with a single portal that keeps the first id. */
  function mergeTouching() {
    if (selected?.field !== 'portals') return false;
    const original = getBrief(), index = selected.index;
    if (JSON.stringify(original.portals[index]) !== selected.run) {
      selected = null;
      setStatus('The selected portal has changed. Select it again first.');
      redraw();
      return true;
    }
    const other = touchingPortal(original, index);
    if (other < 0) { setStatus('No portal touches the selected one on the same side.'); return true; }
    const next = structuredClone(original), a = next.portals[index], b = next.portals[other];
    const [first, second] = (a.axis === 'h' ? a.x < b.x : a.y < b.y) ? [a, b] : [b, a];
    const merged = { ...first, length: first.length + second.length }, keepAt = Math.min(index, other);
    next.portals[keepAt] = merged;
    next.portals.splice(Math.max(index, other), 1);
    rebuildConstraints(next, original);
    if (commit(next, `Merged ${first.id} and ${second.id}.`)) { selected = { field: 'portals', index: keepAt, run: JSON.stringify(merged) }; redraw(); }
    return true;
  }
  const changeRelinquished = cells => {
    const previous = getRelinquished(), now = new Set(cells.map(key));
    if (now.size === previous.length && previous.every(cell => now.has(key(cell)))) { redraw(); return true; }
    const sorted = [...cells].sort((a, b) => a.y - b.y || a.x - b.x);
    return updateRelinquished(sorted, sorted.length ? `Relinquished ${sorted.length} cells.` : 'Cleared relinquished cells.') !== false;
  };
  return {
    setTool(value) { tool = value; drag = null; outline = []; selected = null; hover = null; },
    reset() { drag = null; outline = []; selected = null; hover = null; },
    isDrafting() { return outline.length > 0 || drag !== null; },
    outlineSize: () => outline.length,
    selectedRunLabel: () => selected && runLabel(selected.field, getBrief()?.[selected.field]?.[selected.index]),
    /** A selected hint's strength, or null when no hint is selected. */
    selectedHintStrength: () => selected?.field === 'hints' ? hintStrength(getBrief()?.hints?.[selected.index] ?? {}) : null,
    canMergeSelected: canMerge,
    mergeTouching,
    toggleHintStrength,
    isSelectedRun: ({ field, index }) => selected?.field === field && selected.index === index,
    selectRun,
    clearSelection,
    runsAt(point) {
      const brief = getBrief();
      if (!brief) return [];
      return runTypes.flatMap(({ field }) => (brief[field] ?? []).flatMap((run, index) => {
        const [a, b] = endpoints(run, brief.cellSize);
        const x = Math.max(a.x, Math.min(b.x, point.x));
        const y = Math.max(a.y, Math.min(b.y, point.y));
        const distance = Math.hypot(point.x - x, point.y - y);
        return distance <= 7 ? [{ field, index, label: runLabel(field, run), distance, name: run.id ?? `(${run.x}, ${run.y})` }] : [];
      })).sort((a, b) => a.distance - b.distance);
    },
    finishOutline,
    cancelOutline,
    deleteSelected,
    undoDraft() {
      if (!outline.length) return false;
      outline.pop();
      redraw();
      return true;
    },
    pointerLeave() { hover = null; },
    contextActions(world) {
      const brief = getBrief();
      if (!brief || !tool) return [];
      if (tool === 'outline' && outline.length) return [
        ['Finish outline', finishOutline],
        ['Cancel outline', cancelOutline],
      ];
      if (!['portal', 'hint', 'passable'].includes(tool)) return [];
      const field = tool === 'portal' ? 'portals' : tool === 'hint' ? 'hints' : 'internalGuaranteed';
      const segment = nearestSegment(brief, world, tool === 'passable');
      const index = segment ? (brief[field] ?? []).findIndex(run => Array.from({ length: run.length }, (_, i) => segmentKey(run, i)).includes(segmentKey(segment, 0))) : -1;
      selected = index < 0 ? null : { field, index, run: JSON.stringify(brief[field][index]) };
      redraw();
      return selected ? [['Delete run', deleteSelected], ...(canMerge() ? [['Merge with touching portal', mergeTouching]] : [])] : [];
    },
    pointerDown(event, world) {
      const brief = getBrief();
      if (!brief || !tool) return false;
      if (tool === 'footprint') {
        drag = { pointerId: event.pointerId, cells: new Map(brief.cells.map(c => [key(c), c])), erase: event.shiftKey };
        paint(world); return true;
      }
      if (tool === 'relinquish') {
        drag = { pointerId: event.pointerId, relinquish: true, owned: new Set(brief.cells.map(key)), erase: event.shiftKey,
          cells: new Map(getRelinquished().map(c => [key(c), c])) };
        paint(world); return true;
      }
      if (tool === 'outline') {
        drag = { pointerId: event.pointerId, outline: true, before: outline.length };
        appendOutlinePoint(world);
        redraw(); return true;
      }
      const field = tool === 'portal' ? 'portals' : tool === 'hint' ? 'hints' : 'internalGuaranteed';
      const start = nearestSegment(brief, world, tool === 'passable');
      if (!start) { setStatus('Start on a valid segment.'); return true; }
      const hit = (brief[field] ?? []).findIndex(run => Array.from({ length: run.length }, (_, i) => segmentKey(run, i)).includes(segmentKey(start, 0)));
      selected = hit < 0 ? null : { field, index: hit, run: JSON.stringify(brief[field][hit]) };
      drag = { pointerId: event.pointerId, start, world, field, screenStart: { clientX: event.clientX, clientY: event.clientY }, moved: false };
      redraw(); return true;
    },
    pointerMove(event, world) {
      hover = world;
      if (drag?.pointerId === event.pointerId) {
        if (drag.cells) paint(world);
        else if (drag.outline) { appendOutlinePoint(world); redraw(); }
        else {
          drag.world = world;
          drag.moved = draggedRun(drag.screenStart, event);
          redraw();
        }
      } else if (outline.length || tool) redraw();
    },
    pointerUp(event, world, cancelled) {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const current = drag; drag = null;
      if (cancelled) { if (current.outline) outline.length = current.before; redraw(); return; }
      if (current.outline) { appendOutlinePoint(world); redraw(); return; }
      if (current.relinquish) { changeRelinquished([...current.cells.values()]); return; }
      if (current.cells) { changeCells([...current.cells.values()]); return; }
      if (selected && !draggedRun(current.screenStart, event)) { setStatus('Selected run. Press Delete to remove it, or drag to draw a new run.'); redraw(); return; }
      const original = getBrief(), next = structuredClone(original), run = runBetween(next, current.start, world, current.field === 'internalGuaranteed');
      if (current.field === 'portals' && run.length < MIN_PORTAL_LENGTH) { setStatus(`A portal needs at least ${MIN_PORTAL_LENGTH} segments.`); redraw(); return; }
      const occupied = new Set(current.field === 'hints' ? [] : (next[current.field] ?? []).flatMap(existing => Array.from({ length: existing.length }, (_, i) => segmentKey(existing, i))));
      if (Array.from({ length: run.length }, (_, i) => segmentKey(run, i)).some(segment => occupied.has(segment))) {
        setStatus('The run overlaps an existing run of the same kind. Select and delete it first.'); redraw(); return;
      }
      if (current.field === 'portals') {
        const ids = new Set(next.portals.map(p => p.id)); let n = 1;
        while (ids.has(`portal-${n}`)) n++;
        run.id = `portal-${n}`;
      }
      // A painted hint replaces the strength of the segments it covers; a portal takes its segments from any hint.
      if (current.field === 'hints') { run.strength = getHintStrength(); next.hints = perimeterHints(next, run); }
      else { next[current.field] ??= []; next[current.field].push(run); }
      rebuildConstraints(next, original);
      if (commit(next, `Added ${current.field === 'internalGuaranteed' ? 'internal passable run' : current.field === 'hints' ? `${run.strength} hint` : tool}.`)) {
        reselect(current.field, next, segmentKey(run, 0));
        redraw();
      }
    },
    keyDown(event, deleteKey) {
      if (event.code === 'Escape' && (outline.length || selected)) { outline = []; selected = null; drag = null; redraw(); return true; }
      if (tool === 'outline' && event.code === 'Enter' && event.target === canvas) { finishOutline(); return true; }
      if (tool === 'outline' && outline.length && deleteKey) { outline.pop(); redraw(); return true; }
      if (selected && deleteKey) return deleteSelected();
      return false;
    },
    render(ctx, { dimRelinquished = false } = {}) {
      const brief = getBrief(); if (!brief) return;
      const size = brief.cellSize;
      const line = (run, color, width, dash = []) => {
        const [a, b] = endpoints(run, size);
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
      };
      const cellBox = c => {
        const a = project({ x: c.x * size, y: c.y * size }), b = project({ x: (c.x + 1) * size, y: (c.y + 1) * size });
        return [a.x, a.y, b.x - a.x, b.y - a.y];
      };
      ctx.save();
      // The active fill's relinquished cells, hatched; dimmer while editing the brief.
      const relinquished = drag?.relinquish ? [...drag.cells.values()] : getRelinquished();
      if (relinquished.length) {
        ctx.save();
        ctx.globalAlpha = dimRelinquished ? 0.45 : 1;
        for (const cell of relinquished) {
          ctx.fillStyle = '#b58cff40'; ctx.fillRect(...cellBox(cell));
          ctx.fillStyle = hatchPattern(ctx); ctx.fillRect(...cellBox(cell));
        }
        ctx.restore();
      }
      // A hint's strength shows in its stroke: strong is solid and thick, weak thin and dashed.
      const hintLine = (run, width = 1) => hintStrength(run) === 'strong'
        ? line(run, '#f2ad52', 5.5 * width) : line(run, '#f2ad52', 2.5 * width, [6, 4]);
      const owned = new Set(brief.cells.map(key));
      // A portal ends in a short tick across it and carries its id, so two that meet read as two.
      const portalMarks = (run, color) => {
        const [a, b] = endpoints(run, size), dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        ctx.save();
        ctx.strokeStyle = color; ctx.lineWidth = 2;
        for (const p of [a, b]) { ctx.beginPath(); ctx.moveTo(p.x - nx * 7, p.y - ny * 7); ctx.lineTo(p.x + nx * 7, p.y + ny * 7); ctx.stroke(); }
        if (run.id) {
          const inward = side(owned, run.axis, run.x, run.y) === -1 ? -1 : 1;
          const ox = run.axis === 'v' ? -inward : 0, oy = run.axis === 'h' ? -inward : 0;
          ctx.font = '10px sans-serif'; ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
          const reach = 11 + (ox ? ctx.measureText(run.id).width / 2 : 0);
          ctx.fillText(run.id, (a.x + b.x) / 2 + ox * reach, (a.y + b.y) / 2 + oy * reach);
        }
        ctx.restore();
      };
      // A portal failing the promise stays red, selected or not (#1738): selection adds a halo.
      const failing = failingPortals();
      const failed = (field, run) => field === 'portals' && failing.has(run.id);
      for (const { field, color } of runTypes) {
        (brief[field] ?? []).forEach((run, index) => {
          if (selected?.field === field && selected.index === index) return;
          if (field === 'hints') hintLine(run);
          else line(run, failed(field, run) ? FAILED_PORTAL : color, failed(field, run) ? 6 : 4);
          if (field === 'portals') portalMarks(run, failed(field, run) ? FAILED_PORTAL : color);
        });
      }
      const selectedRun = selected && brief[selected.field]?.[selected.index];
      if (selectedRun && failed(selected.field, selectedRun)) { line(selectedRun, '#ffffff', 11); line(selectedRun, FAILED_PORTAL, 5); }
      else if (selectedRun) line(selectedRun, '#ffffff', selected.field === 'hints' && hintStrength(selectedRun) === 'strong' ? 8 : 6);
      if (selectedRun && selected.field === 'portals') portalMarks(selectedRun, failed(selected.field, selectedRun) ? FAILED_PORTAL : '#ffffff');
      if (drag?.cells && !drag.relinquish) {
        const owned = new Set(brief.cells.map(key));
        ctx.fillStyle = '#65df9c77';
        for (const c of drag.cells.values()) if (!owned.has(key(c))) ctx.fillRect(...cellBox(c));
        ctx.fillStyle = '#ef847999';
        for (const c of brief.cells) if (!drag.cells.has(key(c))) ctx.fillRect(...cellBox(c));
      } else if (drag?.start && (!selected || drag.moved)) line(runBetween(brief, drag.start, drag.world, drag.field === 'internalGuaranteed'), '#ffffff', 5);
      else if ((tool === 'footprint' || tool === 'relinquish') && hover) {
        ctx.strokeStyle = '#ffffff88';
        ctx.lineWidth = 1;
        ctx.strokeRect(...cellBox(cellAt(hover, size)));
      }
      if (!drag && hover && ['portal', 'hint', 'passable'].includes(tool)) {
        const segment = nearestSegment(brief, hover, tool === 'passable');
        if (segment) line({ ...segment, length: 1 }, '#ffffff88', 3);
      }
      if (outline.length) {
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.beginPath();
        outline.forEach((p, i) => { const q = project({ x: p.x * size, y: p.y * size }); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
        if (hover) { const q = project(hover); ctx.lineTo(q.x, q.y); }
        ctx.stroke();
      }
      ctx.restore();
    },
  };
}
