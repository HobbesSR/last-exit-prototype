import { chrome } from './interface/chrome.js';
import { PIECE_NAMES, isAppearanceName } from '../shared/appearance-names.ts';
import { runLength, straightLegs } from '../map/micro/authored-run.ts';

/*
 * Run-edit mode for the Region Editor (#1736): one selected run's posts, pieces, gaps and named
 * pieces drawn on the canvas, edited in place. The run keeps the authored format (20.5,
 * `map/micro/authored-run.ts`): every edit here is a change to `gaps` or `pieces`, in whole cells
 * along the path, committed through the editor's one `edit` path so undo, refusal and the saveable
 * check apply as they do to the inspector's fields.
 *
 * The helpers below take and change plain run objects in cells, so they are tested without a canvas.
 * Positions along a run read the compiler's own traversal, `straightLegs`, computed once per use and
 * passed in (review 1582).
 */

/** Pointer travel, in screen pixels, that turns a press into a drag. */
const DRAG_PIXELS = 4;
/** How near a gap's end, in screen pixels, grabs it. */
const HANDLE_PIXELS = 8;

/** The point at `d` cells along a run's `straightLegs`, in cells. */
export function pointAlong(legs, d) {
  const leg = legs.find(each => d <= each.from + each.length) ?? legs[legs.length - 1];
  const t = Math.max(0, Math.min(leg.length, d - leg.from));
  return { x: leg.start.x + leg.sx * t, y: leg.start.y + leg.sy * t };
}

/** The nearest place on a run's `straightLegs` to `p` (in cells): its distance along the path, and how far off it `p` is. */
export function nearestAlong(legs, p) {
  let best = { d: 0, off: Infinity };
  for (const leg of legs) {
    const t = Math.max(0, Math.min(leg.length, (p.x - leg.start.x) * leg.sx + (p.y - leg.start.y) * leg.sy));
    const off = Math.hypot(p.x - (leg.start.x + leg.sx * t), p.y - (leg.start.y + leg.sy * t));
    if (off < best.off) best = { d: leg.from + t, off };
  }
  return best;
}

/** Whether a named piece dresses cell `cell`: a span by overlap, a point piece by the cell it starts in. */
export function pieceCovers(piece, cell, length) {
  if (piece.span > 0) return piece.at < cell + 1 && piece.at + piece.span > cell;
  return Math.min(Math.floor(piece.at), length - 1) === cell;
}

/** What cell `cell` of the run is: in a gap, dressed by a named piece, or plain solid. A gap wins over a piece. */
export function partAt(run, cell) {
  const gap = (run.gaps ?? []).findIndex(each => cell >= each.at && cell < each.at + each.span);
  if (gap >= 0) return { kind: 'gap', index: gap, cell };
  const length = runLength(run.points);
  const piece = (run.pieces ?? []).findIndex(each => pieceCovers(each, cell, length));
  if (piece >= 0) return { kind: 'piece', index: piece, cell };
  return { kind: 'solid', cell };
}

/** The shared piece name after `name`, then none; a name outside the list moves to the first. */
export function nextPieceName(name) {
  if (name === undefined) return PIECE_NAMES[0];
  const i = PIECE_NAMES.indexOf(name);
  return i < 0 ? PIECE_NAMES[0] : PIECE_NAMES[i + 1];
}

const dropEmpty = (run, key) => { if (run[key] && !run[key].length) delete run[key]; };

/** Set the piece name on a part (undefined clears it): a gap's dressing, or a cell's own piece. */
export function namePart(run, part, name) {
  if (part.kind === 'gap') {
    if (name) run.gaps[part.index].piece = name;
    else delete run.gaps[part.index].piece;
  } else if (part.kind === 'piece') {
    if (name) run.pieces[part.index].name = name;
    else run.pieces.splice(part.index, 1);
    dropEmpty(run, 'pieces');
  } else if (name) (run.pieces ??= []).push({ name, at: part.cell, span: 1 });
}

/** The name a part carries now. */
export const partName = (run, part) => part.kind === 'gap' ? run.gaps[part.index].piece
  : part.kind === 'piece' ? run.pieces[part.index].name : undefined;

/** Click: move a part to the next piece name, wrapping back to none. */
export const cyclePart = (run, part) => namePart(run, part, nextPieceName(partName(run, part)));

/** Remove a gap, or a named piece. */
export function removePart(run, part) {
  if (part.kind === 'gap') {
    run.gaps.splice(part.index, 1);
    dropEmpty(run, 'gaps');
  } else if (part.kind === 'piece') {
    run.pieces.splice(part.index, 1);
    dropEmpty(run, 'pieces');
  }
}

/** The open stretch a gap may grow or move in: from the end of the gap before it to the start of the one after. */
export function gapRoom(run, index) {
  const gaps = run.gaps ?? [], self = gaps[index];
  return freeRoom(run, self.at, self.at + self.span, index);
}

/** The free stretch around [from, to): bounded by the run's ends and every other gap. */
function freeRoom(run, from, to, skip = -1) {
  let lo = 0, hi = runLength(run.points);
  (run.gaps ?? []).forEach((gap, i) => {
    if (i === skip) return;
    if (gap.at + gap.span <= from) lo = Math.max(lo, gap.at + gap.span);
    else if (gap.at >= to) hi = Math.min(hi, gap.at);
  });
  return { lo, hi };
}

/**
 * A gap's span after one of its ends is dragged to `d` cells along the run, rounded to whole cells
 * and kept inside its room. Dragging an end onto the other end leaves a span of 0: remove the gap.
 */
export function draggedGap(run, index, end, d) {
  const gap = run.gaps[index], { lo, hi } = gapRoom(run, index), to = gap.at + gap.span;
  const cell = Math.round(d);
  if (end === 'start') {
    const at = Math.max(lo, Math.min(to, cell));
    return { at, span: to - at };
  }
  return { at: gap.at, span: Math.max(gap.at, Math.min(hi, cell)) - gap.at };
}

/** A gap moved whole by `delta` cells, kept inside its room. */
export function movedGap(run, index, delta) {
  const gap = run.gaps[index], { lo, hi } = gapRoom(run, index);
  return { at: Math.max(lo, Math.min(hi - gap.span, gap.at + Math.round(delta))), span: gap.span };
}

/** A new gap over the cells from `first` to `last`, cut short at the gaps on either side of `first`. */
export function newGap(run, first, last) {
  const { lo, hi } = freeRoom(run, first, first + 1);
  const from = Math.max(lo, Math.min(first, last)), to = Math.min(hi, Math.max(first, last) + 1);
  return { at: from, span: to - from };
}

/** Write a gap's new span, or remove it when the span is 0. */
export function setGap(run, index, { at, span }) {
  if (span < 1) {
    removePart(run, { kind: 'gap', index });
    return;
  }
  run.gaps[index].at = at;
  run.gaps[index].span = span;
}

/**
 * The run-edit controller. `getRun(id)` reads the live run, so an undo that replaced or removed it
 * is seen at once. `editRun(id, change, message)` commits one change through the editor's `edit`.
 */
export function createRunEditor({ getRun, getCellSize, project, editRun, draw, setStatus }) {
  let id = null;
  let hover = null;
  let press = null;
  /** Where the pointer last was over the canvas, in world units; null once it leaves. */
  let pointerWorld = null;

  const run = () => (id === null ? undefined : getRun(id));
  const cellScreen = () => {
    const cellSize = getCellSize(), a = project({ x: 0, y: 0 }), b = project({ x: cellSize, y: 0 });
    return Math.abs(b.x - a.x);
  };
  const screenAt = (legs, d) => {
    const p = pointAlong(legs, d), cellSize = getCellSize();
    return project({ x: p.x * cellSize, y: p.y * cellSize });
  };
  const along = (legs, world) => {
    const cellSize = getCellSize();
    return nearestAlong(legs, { x: world.x / cellSize, y: world.y / cellSize });
  };

  /**
   * What is under the pointer: the cell of the run it is on (`part`), and the gap ends within reach
   * (`handles`), nearest first. Two gaps that touch put two ends on one spot; both stay candidates,
   * and the drag's direction picks between them (review 1582).
   */
  function hitTest(world) {
    const live = run();
    if (!live || !world) return null;
    const legs = straightLegs(live.points), point = project(world);
    const length = runLength(live.points), perCell = cellScreen();
    const reachable = [];
    for (const [index, gap] of (live.gaps ?? []).entries()) {
      for (const [end, d] of [['start', gap.at], ['end', gap.at + gap.span]]) {
        const q = screenAt(legs, d), distance = Math.hypot(q.x - point.x, q.y - point.y);
        if (distance <= HANDLE_PIXELS) reachable.push({ end, index, distance });
      }
    }
    const nearest = Math.min(...reachable.map(handle => handle.distance));
    const handles = reachable.filter(handle => handle.distance <= nearest + 0.5).map(({ end, index }) => ({ end, index }));
    const near = along(legs, world);
    const onRun = near.off * perCell <= Math.max(10, (live.thickness * perCell) / 2 + 6);
    if (!onRun && !handles.length) return null;
    // The cell under the pointer; off the wall but on a handle, the handle's gap.
    const part = onRun ? partAt(live, Math.max(0, Math.min(length - 1, Math.floor(near.d))))
      : { kind: 'gap', index: handles[0].index, cell: live.gaps[handles[0].index].at };
    return { part, handles, d: near.d };
  }

  /** The handle a drag takes: the only one, or between touching gaps the one that can move that way. */
  function chosenHandle(handles, delta) {
    if (handles.length < 2) return handles[0];
    const wanted = delta > 0 ? 'start' : 'end';
    return handles.find(handle => handle.end === wanted) ?? handles[0];
  }

  const describe = part => part.kind === 'gap' ? `gap ${part.index + 1}` : `cell ${part.cell}`;

  function commit(change, message) {
    const ok = editRun(id, change, message);
    hover = null;
    return ok;
  }

  const api = {
    isActive: () => !!run(),
    id: () => (run() ? id : null),
    isDragging: () => !!press?.moved,
    /** `world` is where the pointer is over the canvas now, or null when it is off it. */
    enter(runId, world = null) {
      if (!getRun(runId)) return false;
      id = runId;
      press = null;
      // The pointer is taken as it is now, never as it was in an earlier visit to the mode (review 1584).
      pointerWorld = world;
      hover = hitTest(world);
      setStatus(`Editing ${runId} in place. Esc returns to normal editing.`);
      draw();
      return true;
    },
    exit(status = true) {
      if (id === null) return false;
      const was = id;
      id = null;
      hover = press = pointerWorld = null;
      if (status) setStatus(`Finished editing ${was}.`);
      draw();
      return true;
    },
    /** True when the press landed on the run; false lets the editor treat it as a normal press. */
    pointerDown(event, point, world) {
      pointerWorld = world;
      const hit = hitTest(world);
      if (!hit) return false;
      press = { hit, handle: null, startScreen: point, startD: hit.d, moved: false, preview: null, pointerId: event.pointerId };
      return true;
    },
    pointerMove(event, point, world) {
      const live = run();
      if (!live) return false;
      pointerWorld = world;
      if (!press || press.pointerId !== event.pointerId) {
        const next = hitTest(world);
        const changed = JSON.stringify(next && { ...next, d: undefined }) !== JSON.stringify(hover && { ...hover, d: undefined });
        hover = next;
        return changed;
      }
      if (!press.moved && Math.hypot(point.x - press.startScreen.x, point.y - press.startScreen.y) < DRAG_PIXELS) return false;
      const d = along(straightLegs(live.points), world).d;
      const { hit } = press;
      if (!press.moved) press.handle = chosenHandle(hit.handles, d - press.startD) ?? null;
      press.moved = true;
      if (press.handle) press.preview = { index: press.handle.index, ...draggedGap(live, press.handle.index, press.handle.end, d) };
      else if (hit.part.kind === 'gap') press.preview = { index: hit.part.index, ...movedGap(live, hit.part.index, d - press.startD) };
      else {
        const length = runLength(live.points);
        press.preview = { index: -1, ...newGap(live, hit.part.cell, Math.max(0, Math.min(length - 1, Math.floor(d)))) };
      }
      return true;
    },
    pointerUp(event, cancelled) {
      if (!press || press.pointerId !== event.pointerId) return false;
      const { hit, moved, preview } = press;
      press = null;
      if (cancelled) { draw(); return true; }
      if (!moved) {
        // A click acts on the cell under it; on a gap's end off the wall, on that gap.
        const { part } = hit, after = nextPieceName(partName(run(), part));
        commit(target => cyclePart(target, partAt(target, part.cell)),
          after ? `Named ${describe(part)} ${after}.` : `Cleared the piece on ${describe(part)}.`);
        return true;
      }
      if (!preview) { draw(); return true; }
      if (preview.index < 0) {
        if (preview.span < 1) { draw(); return true; }
        commit(target => { (target.gaps ??= []).push({ at: preview.at, span: preview.span }); }, `Added a ${preview.span}-cell gap.`);
      } else if (preview.span < 1) {
        commit(target => setGap(target, preview.index, preview), 'Removed gap.');
      } else {
        commit(target => setGap(target, preview.index, preview), `Gap ${preview.index + 1} now covers cells ${preview.at} to ${preview.at + preview.span - 1}.`);
      }
      return true;
    },
    /** Menu commands for the part under the pointer: name it from the shared list, clear it, remove it, or open a gap. */
    menuActions(world) {
      const hit = hitTest(world);
      const actions = [];
      if (hit?.part) {
        const { part } = hit, live = run(), current = partName(live, part);
        const named = name => target => namePart(target, partAt(target, part.cell), name);
        for (const name of PIECE_NAMES) {
          actions.push([`${name === current ? '✓ ' : ''}Name ${describe(part)} ${name}`, () => commit(named(name), `Named ${describe(part)} ${name}.`)]);
        }
        if (current !== undefined) actions.push([`Clear piece on ${describe(part)}`, () => commit(named(undefined), `Cleared the piece on ${describe(part)}.`)]);
        if (part.kind === 'gap') actions.push(['Remove gap', () => commit(target => removePart(target, partAt(target, part.cell)), 'Removed gap.')]);
        else actions.push(['Open a gap here', () => commit(target => { (target.gaps ??= []).push(newGap(target, part.cell, part.cell)); }, 'Added a 1-cell gap.')]);
      }
      actions.push(['Finish editing run', () => api.exit()]);
      return actions;
    },
    /** Delete or Backspace removes the gap or named piece under the pointer; the run itself stays. */
    deleteHovered() {
      // Hit-test the live run afresh: an undo or redo since the pointer last moved may have changed it (review 1582).
      const part = hitTest(pointerWorld)?.part;
      if (!part || part.kind === 'solid') {
        setStatus('Point at a gap or a named piece to remove it. Esc returns to normal editing.');
        return true;
      }
      commit(target => removePart(target, partAt(target, part.cell)), part.kind === 'gap' ? 'Removed gap.' : 'Removed piece.');
      return true;
    },
    /** The pointer left the canvas: nothing is under it any more. */
    pointerLeave() {
      pointerWorld = null;
      const had = !!hover;
      hover = null;
      return had;
    },
    render(ctx) {
      const live = run();
      if (!live) return null;
      const { a: sx, d: sy } = ctx.getTransform();
      const legs = straightLegs(live.points), length = runLength(live.points), perCell = cellScreen();
      const width = Math.max(6, live.thickness * perCell);
      const gaps = live.gaps ?? [];
      const preview = press?.preview;
      const shown = gaps.map((gap, i) => (preview?.index === i ? preview : gap));
      if (preview?.index < 0 && preview.span > 0) shown.push(preview);
      const open = cell => shown.some(gap => cell >= gap.at && cell < gap.at + gap.span);
      ctx.save();
      // Dim the rest so the run reads as the thing being edited.
      ctx.fillStyle = chrome('backdrop');
      ctx.fillRect(0, 0, ctx.canvas.width / sx, ctx.canvas.height / sy);
      ctx.lineCap = 'butt';
      let posts = 0;
      for (let cell = 0; cell < length; cell++) {
        const p = screenAt(legs, cell), q = screenAt(legs, cell + 1);
        const hovered = !hover?.handles.length && hover?.part.cell === cell && !press?.moved;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
        if (open(cell)) {
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = hovered ? chrome('accent-hover') : chrome('warning');
          ctx.lineWidth = 2;
        } else {
          ctx.setLineDash([]);
          ctx.strokeStyle = hovered ? chrome('text') : chrome('text-muted');
          ctx.lineWidth = width;
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
      // A post at every cell boundary with wall on either side marks each piece.
      for (let d = 0; d <= length; d++) {
        if (open(d) && (d === 0 || open(d - 1))) continue;
        const p = screenAt(legs, d);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = chrome('bg');
        ctx.fill();
        ctx.strokeStyle = chrome('text-muted');
        ctx.lineWidth = 1.5;
        ctx.stroke();
        posts++;
      }
      ctx.font = `bold 11px ${chrome('font')}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = (name, from, to) => {
        const mid = screenAt(legs, (from + to) / 2);
        const text = isAppearanceName('piece', name) ? name : `${name} ?`;
        const w = ctx.measureText(text).width + 8;
        ctx.fillStyle = chrome('backdrop');
        ctx.fillRect(mid.x - w / 2, mid.y - width / 2 - 17, w, 14);
        ctx.fillStyle = isAppearanceName('piece', name) ? chrome('accent-hover') : chrome('danger');
        ctx.fillText(text, mid.x, mid.y - width / 2 - 10);
      };
      // Gap ends are handles; a gap dragged shut is marked for removal.
      shown.forEach((gap, i) => {
        const dragged = preview && (preview.index === i || (preview.index < 0 && i === shown.length - 1));
        for (const [end, d] of [['start', gap.at], ['end', gap.at + gap.span]]) {
          const p = screenAt(legs, d);
          const hot = [press?.handle, ...(press ? [] : hover?.handles ?? [])].some(handle => handle?.end === end && handle.index === i);
          ctx.fillStyle = gap.span < 1 ? chrome('danger') : hot ? chrome('text') : chrome('warning');
          ctx.strokeStyle = chrome('bg');
          ctx.lineWidth = 1;
          ctx.fillRect(p.x - 5, p.y - 5, 10, 10);
          ctx.strokeRect(p.x - 5, p.y - 5, 10, 10);
        }
        const name = i < gaps.length ? gaps[i].piece : undefined;
        if (name && gap.span > 0) label(name, gap.at, gap.at + gap.span);
        if (dragged && gap.span < 1) {
          const p = screenAt(legs, gap.at);
          ctx.fillStyle = chrome('danger');
          ctx.fillText('remove', p.x, p.y + width / 2 + 12);
        }
      });
      for (const piece of live.pieces ?? []) {
        const span = piece.span > 0 ? piece.span : 0;
        label(piece.name, piece.at, piece.at + (span || (piece.at < length ? 1 : 0)));
      }
      ctx.restore();
      return { id, cells: length, posts, gaps: shown.filter(gap => gap.span > 0).length, pieces: (live.pieces ?? []).length + gaps.filter(gap => gap.piece).length };
    },
  };
  return api;
}
