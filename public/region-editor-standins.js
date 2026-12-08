import { appearanceNameIssues, isAppearanceName } from '/shared/appearance-names.ts';

/*
 * Stand-in drawing for appearance outlines (#1705). It reads only the compiled outline records
 * (`element.template.appearance.outlines`, world units) and draws one generic marking set, with no
 * art per kind or skin: the path, a direction arrow per leg, a dot at every joint, open caps at each
 * gap, and a labelled anchor for each named piece. Unknown names are drawn in a warning style so an
 * author sees which anchor or outline the renderer will draw plain. Presentation only: collision comes
 * from the compiled obstacles, and the game renderer never imports this.
 */

const COLOURS = { path: '#72d8d2', selected: '#f2ca55', gap: '#ff9d5c', piece: '#b8ec76', warn: '#ff4fd8' };

/** Measure an outline's legs so a distance along the path maps to a point and a direction. */
function measure(points, closed) {
  const legs = [];
  let total = 0;
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    legs.push({ a, b, length, start: total });
    total += length;
  }
  return { legs, total };
}

function pointAt({ legs, total }, distance) {
  const d = Math.max(0, Math.min(total, distance));
  const leg = legs.find(candidate => d <= candidate.start + candidate.length) ?? legs[legs.length - 1];
  const t = leg.length ? (d - leg.start) / leg.length : 0;
  const dx = leg.length ? (leg.b.x - leg.a.x) / leg.length : 1, dy = leg.length ? (leg.b.y - leg.a.y) / leg.length : 0;
  return { x: leg.a.x + (leg.b.x - leg.a.x) * t, y: leg.a.y + (leg.b.y - leg.a.y) * t, dx, dy };
}

/** The polyline between two distances along the path, keeping the joints in between. */
function slice(measured, from, to) {
  const points = [pointAt(measured, from)];
  for (const leg of measured.legs) if (leg.start > from && leg.start < to) points.push(leg.a);
  points.push(pointAt(measured, to));
  return points;
}

function trace(ctx, project, points) {
  ctx.beginPath();
  points.forEach((p, i) => {
    const q = project(p);
    i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
  });
}

function label(ctx, text, x, y, colour) {
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'left';
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#0b1515';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = colour;
  ctx.fillText(text, x, y);
}

/** Every outline record in a built region's elements, placed at its element's position. */
export function outlineRecords(elements) {
  return elements.flatMap(element => (element.template.appearance?.outlines ?? []).map(outline => ({
    label: element.label,
    outline: { ...outline, points: outline.points.map(p => ({ x: p.x + element.x, y: p.y + element.y })) },
  })));
}

/** Whether an outline's own appearance names (not its pieces') hold an unknown or legacy name. */
export function outlineNameIssues(outline) {
  const own = {};
  for (const key of ['material', 'wear', 'theme', 'color']) if (outline[key] !== undefined) own[key] = outline[key];
  return appearanceNameIssues(own, outline.id ?? 'outline');
}

/**
 * Draw the stand-ins for every outline in `elements` and return what was drawn, for tests and the
 * debug view. `selected` holds element labels to highlight.
 */
export function drawStandIns(ctx, project, elements, { selected = new Set() } = {}) {
  const drawn = { outlines: 0, arrows: 0, joints: 0, gaps: 0, pieces: 0, flagged: 0, anchors: [] };
  ctx.save();
  ctx.setLineDash([]);
  for (const { label: owner, outline } of outlineRecords(elements)) {
    const { points, closed } = outline;
    if (points.length < 2) continue;
    drawn.outlines++;
    const measured = measure(points, closed);
    const flagged = outlineNameIssues(outline).length > 0;
    const colour = flagged ? COLOURS.warn : selected.has(owner) ? COLOURS.selected : COLOURS.path;
    if (flagged) drawn.flagged++;

    ctx.strokeStyle = colour;
    ctx.lineWidth = selected.has(owner) ? 2.5 : 1.5;
    ctx.setLineDash(flagged ? [6, 4] : []);
    trace(ctx, project, points);
    if (closed) ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);

    // One arrow per leg, at its middle, pointing the way the path runs.
    ctx.fillStyle = colour;
    for (const leg of measured.legs) {
      const mid = pointAt(measured, leg.start + leg.length / 2), p = project(mid);
      const a = project(leg.a), b = project(leg.b);
      if (Math.hypot(b.x - a.x, b.y - a.y) < 14) continue;
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      ctx.beginPath();
      ctx.moveTo(p.x + Math.cos(angle) * 6, p.y + Math.sin(angle) * 6);
      ctx.lineTo(p.x + Math.cos(angle + 2.5) * 5, p.y + Math.sin(angle + 2.5) * 5);
      ctx.lineTo(p.x + Math.cos(angle - 2.5) * 5, p.y + Math.sin(angle - 2.5) * 5);
      ctx.closePath();
      ctx.fill();
      drawn.arrows++;
    }

    // A dot at every joint; the first point also gets a ring so the direction has a start.
    points.forEach((point, i) => {
      const p = project(point);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
      if (i === 0) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
      drawn.joints++;
    });

    // A gap is open ground: a dashed stretch between two caps across the path.
    for (const gap of outline.gaps ?? []) {
      ctx.strokeStyle = COLOURS.gap;
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      trace(ctx, project, slice(measured, gap.at, gap.at + gap.span));
      ctx.stroke();
      ctx.setLineDash([]);
      for (const distance of [gap.at, gap.at + gap.span]) {
        const end = pointAt(measured, distance), p = project(end);
        const nx = -end.dy, ny = end.dx;
        ctx.beginPath();
        ctx.moveTo(p.x + nx * 8, p.y + ny * 8);
        ctx.lineTo(p.x - nx * 8, p.y - ny * 8);
        ctx.stroke();
      }
      drawn.gaps++;
    }

    // A named piece is a labelled diamond; its span, if any, is a highlighted stretch.
    for (const piece of outline.pieces ?? []) {
      const known = isAppearanceName('piece', piece.name);
      const pieceColour = known ? COLOURS.piece : COLOURS.warn;
      if (!known) drawn.flagged++;
      if (piece.span) {
        ctx.strokeStyle = pieceColour;
        ctx.lineWidth = 5;
        ctx.globalAlpha = 0.45;
        trace(ctx, project, slice(measured, piece.at, piece.at + piece.span));
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      const anchor = pointAt(measured, piece.at + (piece.span ?? 0) / 2), p = project(anchor);
      ctx.strokeStyle = pieceColour;
      ctx.fillStyle = known ? pieceColour : '#0b1515';
      ctx.lineWidth = 1.5;
      ctx.setLineDash(known ? [] : [3, 2]);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 6);
      ctx.lineTo(p.x + 6, p.y);
      ctx.lineTo(p.x, p.y + 6);
      ctx.lineTo(p.x - 6, p.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      label(ctx, known ? piece.name : `? ${piece.name}`, p.x + 8, p.y - 7, pieceColour);
      drawn.pieces++;
      drawn.anchors.push({ owner, name: piece.name, known });
    }
    if (flagged) {
      const start = project(points[0]);
      label(ctx, '?', start.x + 8, start.y + 14, COLOURS.warn);
    }
  }
  ctx.restore();
  return drawn;
}
