import { PIECE_NAMES, isAppearanceName } from '../shared/appearance-names.ts';
import { runLength } from '../map/micro/authored-run.ts';

/*
 * Run-edit mode for the Region Editor (#1736): one selected run's posts, pieces, gaps and named
 * pieces drawn on the canvas, edited in place. The run keeps the authored format (20.5,
 * `map/micro/authored-run.ts`): every edit here is a change to `gaps` or `pieces`, in whole cells
 * along the path, committed through the editor's one `edit` path so undo, refusal and the saveable
 * check apply as they do to the inspector's fields.
 *
 * The helpers below take and change plain run objects in cells, so they are tested without a canvas.
 */

/** Pointer travel, in screen pixels, that turns a press into a drag. */
const DRAG_PIXELS = 4;
/** How near a gap's end, in screen pixels, grabs it. */
const HANDLE_PIXELS = 8;

/** The run's legs, each with its distance from the first point. */
function legs(points) {
  const out = [];
  let from = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    out.push({ a, sx: Math.sign(b.x - a.x), sy: Math.sign(b.y - a.y), from, length });
    from += length;
  }
  return out;
}

/** The point at `d` cells along the path, in cells. */
export function pointAlong(points, d) {
  const all = legs(points);
  const leg = all.find(each => d <= each.from + each.length) ?? all[all.length - 1];
  const t = Math.max(0, Math.min(leg.length, d - leg.from));
  return { x: leg.a.x + leg.sx * t, y: leg.a.y + leg.sy * t };
}

/** The nearest place on the path to `p` (in cells): its distance along the path, and how far off it `p` is. */
export function nearestAlong(points, p) {
  let best = { d: 0, off: Infinity };
  for (const leg of legs(points)) {
    const t = Math.max(0, Math.min(leg.length, (p.x - leg.a.x) * leg.sx + (p.y - leg.a.y) * leg.sy));
    const off = Math.hypot(p.x - (leg.a.x + leg.sx * t), p.y - (leg.a.y + leg.sy * t));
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

  const run = () => (id === null ? undefined : getRun(id));
  const cellScreen = () => {
    const cellSize = getCellSize(), a = project({ x: 0, y: 0 }), b = project({ x: cellSize, y: 0 });
    return Math.abs(b.x - a.x);
  };
  const screenAt = (points, d) => {
    const p = pointAlong(points, d), cellSize = getCellSize();
    return project({ x: p.x * cellSize, y: p.y * cellSize });
  };

  /** What is under a screen point: a cell of the run (`part`), with the gap end (`handle`) it grabs, or nothing. */
  function hitTest(point, world) {
    const live = run();
    if (!live) return null;
    const length = runLength(live.points);
    for (const [index, gap] of (live.gaps ?? []).entries()) {
      for (const [end, d] of [['start', gap.at], ['end', gap.at + gap.span]]) {
        const q = screenAt(live.points, d);
        if (Math.hypot(q.x - point.x, q.y - point.y) <= HANDLE_PIXELS) return { handle: end, index, d, part: { kind: 'gap', index, cell: gap.at } };
      }
    }
    const cellSize = getCellSize(), perCell = cellScreen();
    const near = nearestAlong(live.points, { x: world.x / cellSize, y: world.y / cellSize });
    const reach = Math.max(10, (live.thickness * perCell) / 2 + 6);
    if (near.off * perCell > reach) return null;
    const cell = Math.max(0, Math.min(length - 1, Math.floor(near.d)));
    return { part: partAt(live, cell), d: near.d };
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
    enter(runId) {
      if (!getRun(runId)) return false;
      id = runId;
      hover = press = null;
      setStatus(`Editing ${runId} in place. Esc returns to normal editing.`);
      draw();
      return true;
    },
    exit(status = true) {
      if (id === null) return false;
      const was = id;
      id = null;
      hover = press = null;
      if (status) setStatus(`Finished editing ${was}.`);
      draw();
      return true;
    },
    /** True when the press landed on the run; false lets the editor treat it as a normal press. */
    pointerDown(event, point, world) {
      const hit = hitTest(point, world);
      if (!hit) return false;
      press = { hit, startScreen: point, startD: hit.d, moved: false, preview: null, pointerId: event.pointerId };
      return true;
    },
    pointerMove(event, point, world) {
      const live = run();
      if (!live) return false;
      if (!press || press.pointerId !== event.pointerId) {
        const next = hitTest(point, world);
        const changed = JSON.stringify(next && { ...next, d: undefined }) !== JSON.stringify(hover && { ...hover, d: undefined });
        hover = next;
        return changed;
      }
      if (!press.moved && Math.hypot(point.x - press.startScreen.x, point.y - press.startScreen.y) < DRAG_PIXELS) return false;
      press.moved = true;
      const cellSize = getCellSize();
      const d = nearestAlong(live.points, { x: world.x / cellSize, y: world.y / cellSize }).d;
      const { hit } = press;
      if (hit.handle) press.preview = { index: hit.index, ...draggedGap(live, hit.index, hit.handle, d) };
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
        // A click on a gap's end, which on a short gap is most of it, cycles that gap.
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
    menuActions(point, world) {
      const hit = hitTest(point, world);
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
      const part = hover?.part;
      if (!part || part.kind === 'solid') {
        setStatus('Point at a gap or a named piece to remove it. Esc returns to normal editing.');
        return true;
      }
      const cell = part.kind === 'gap' ? run().gaps[part.index].at : part.cell;
      commit(target => removePart(target, partAt(target, cell)), part.kind === 'gap' ? 'Removed gap.' : 'Removed piece.');
      return true;
    },
    render(ctx) {
      const live = run();
      if (!live) return null;
      const { a: sx, d: sy } = ctx.getTransform();
      const length = runLength(live.points), perCell = cellScreen();
      const width = Math.max(6, live.thickness * perCell);
      const gaps = live.gaps ?? [];
      const preview = press?.preview;
      const shown = gaps.map((gap, i) => (preview?.index === i ? preview : gap));
      if (preview?.index < 0 && preview.span > 0) shown.push(preview);
      const open = cell => shown.some(gap => cell >= gap.at && cell < gap.at + gap.span);
      ctx.save();
      // Dim the rest so the run reads as the thing being edited.
      ctx.fillStyle = 'rgba(6, 14, 14, 0.5)';
      ctx.fillRect(0, 0, ctx.canvas.width / sx, ctx.canvas.height / sy);
      ctx.lineCap = 'butt';
      let posts = 0;
      for (let cell = 0; cell < length; cell++) {
        const p = screenAt(live.points, cell), q = screenAt(live.points, cell + 1);
        const hovered = !hover?.handle && hover?.part?.cell === cell && !press?.moved;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
        if (open(cell)) {
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = hovered ? '#fff3bb' : '#f2ca55';
          ctx.lineWidth = 2;
        } else {
          ctx.setLineDash([]);
          ctx.strokeStyle = hovered ? '#ffffff' : '#c9d8cf';
          ctx.lineWidth = width;
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
      // A post at every cell boundary with wall on either side marks each piece.
      for (let d = 0; d <= length; d++) {
        if (open(d) && (d === 0 || open(d - 1))) continue;
        const p = screenAt(live.points, d);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = '#0b1515';
        ctx.fill();
        ctx.strokeStyle = '#c9d8cf';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        posts++;
      }
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = (name, from, to) => {
        const mid = screenAt(live.points, (from + to) / 2);
        const text = isAppearanceName('piece', name) ? name : `${name} ?`;
        const w = ctx.measureText(text).width + 8;
        ctx.fillStyle = '#0b1515e6';
        ctx.fillRect(mid.x - w / 2, mid.y - width / 2 - 17, w, 14);
        ctx.fillStyle = isAppearanceName('piece', name) ? '#fff3bb' : '#ff5fd2';
        ctx.fillText(text, mid.x, mid.y - width / 2 - 10);
      };
      // Gap ends are handles; a gap dragged shut is marked for removal.
      shown.forEach((gap, i) => {
        const dragged = preview && (preview.index === i || (preview.index < 0 && i === shown.length - 1));
        for (const [end, d] of [['start', gap.at], ['end', gap.at + gap.span]]) {
          const p = screenAt(live.points, d);
          const hot = (hover?.handle === end && hover.index === i) || (press?.hit.handle === end && press.hit.index === i);
          ctx.fillStyle = gap.span < 1 ? '#ff6b6b' : hot ? '#ffffff' : '#f2ca55';
          ctx.strokeStyle = '#0b1515';
          ctx.lineWidth = 1;
          ctx.fillRect(p.x - 5, p.y - 5, 10, 10);
          ctx.strokeRect(p.x - 5, p.y - 5, 10, 10);
        }
        const name = i < gaps.length ? gaps[i].piece : undefined;
        if (name && gap.span > 0) label(name, gap.at, gap.at + gap.span);
        if (dragged && gap.span < 1) {
          const p = screenAt(live.points, gap.at);
          ctx.fillStyle = '#ff6b6b';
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
