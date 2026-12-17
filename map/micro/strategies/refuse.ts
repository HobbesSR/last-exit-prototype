import { rect, type Shape } from '../../../shared/shape.ts';
import { atan2, cos, sin } from '../../../shared/math.ts';
import { cellKey, compareCells } from '../../kernel/cell.ts';
import { createFillMask, elementShapes, shapesShareArea } from '../geometry.ts';
import { hintStrength, ownedOf, portalMargin, stretchesOf } from '../hints.ts';
import { regionNotablePoints } from '../notable-points.ts';
import { salvageAt } from '../placeables/salvage.ts';
import type { SitingCanvas } from '../canvas.ts';
import { rng } from '../random.ts';
import { builtRegion } from '../result.ts';
import { attestPortalConnectivity } from '../attestation.ts';
import type { BuiltRegion, RegionBrief } from '../types.ts';
import { fraction, liveCord, unfilledRegion } from './scatter.ts';
import { placeSalvageLoot } from './salvage-loot.ts';

export function buildRefuse(brief: RegionBrief): BuiltRegion {
  if (!createFillMask(brief).cells.length) return unfilledRegion(brief);
  const canvas = liveCord(brief, 'Refuse');
  const density = fraction(brief, 'Refuse', 'density', 0.75);
  const counts = growScrap(brief, canvas, density / 3.7);
  const elements = [...canvas.elements];
  return attestPortalConnectivity(
    builtRegion(brief, elements, placeSalvageLoot(brief, elements), [], counts),
    { basis: 'sdk-witness', note: 'live cord preserves portal reach' },
  );
}

/** The same bent runs spill into gaps between sorting rows. */
export function growScrap(brief: RegionBrief, canvas: SitingCanvas, piecesPerCell: number,
  accepts?: (shape: Shape) => boolean) {
  const random = rng(brief.seed, `${brief.id}:windrows`);
  const size = brief.cellSize;
  const cells = [...canvas.fill.cells].sort(compareCells);
  const owned = new Set(cells.map(cellKey));
  const corners = regionNotablePoints(brief).filter(mark => mark.kind === 'convex-corner' || mark.kind === 'reflex-corner');
  const nearCorner = new Set<string>();
  for (const corner of corners) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++)
    nearCorner.add(`${corner.point.x / size + x},${corner.point.y / size + y}`);
  const hinted = new Map<string, { inward: { x: number; y: number }; rank: number }>();
  const boundary = ownedOf(brief);
  for (const hint of brief.hints ?? []) for (const stretch of stretchesOf(hint, boundary)) {
    const key = cellKey(stretch.cell), rank = hintStrength(hint) === 'strong' ? 2 : 1;
    if ((hinted.get(key)?.rank ?? 0) < rank) hinted.set(key, { inward: stretch.inward, rank });
  }
  const margin = new Set(portalMargin(brief, 2).map(cellKey));
  const candidates = random.shuffle(cells);
  // A few roots close to corners make accumulation against boundaries more likely.
  const preferred = new Set(candidates.filter(c => nearCorner.has(cellKey(c)) && random.next() < 0.16));
  const priority = (c: typeof cells[number]) => (hinted.get(cellKey(c))?.rank ?? 0) * 2
    + Number(preferred.has(c)) - (margin.has(cellKey(c)) ? 4 : 0);
  candidates.sort((a, b) => priority(b) - priority(a));
  const target = Math.ceil(cells.length * piecesPerCell);
  let groups = 0, piles = 0, tall = 0;
  const shoulders = [];
  // Avoid a cord search for a piece that would overlap existing scrap.
  const occupied = canvas.elements.flatMap(e => e.template.encloses
    ? [rect(e.x, e.y, e.template.w, e.template.h)] : elementShapes(e));
  function place(element: ReturnType<typeof salvageAt>, gap = 0) {
    const areas = elementShapes(element);
    const shape = areas[0]!;
    if (!canvas.fits(shape) || (gap && !canvas.spaced(shape, gap))) return false;
    if (accepts && !accepts(shape)) return false;
    if (occupied.some(other => shapesShareArea(shape, other))) return false;
    if (!canvas.commit({ elements: [element], areas, extents: areas })) return false;
    occupied.push(shape);
    piles++;
    return true;
  }

  // Use cells only to find seeds. Grow in world space until the next piece
  // would cross the boundary, another accumulation or the live portal cord.
  for (const root of candidates) {
    if (piles >= target) break;
    const inward = hinted.get(cellKey(root))?.inward ?? random.shuffle([{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }])
      .find(d => !owned.has(cellKey({ x: root.x - d.x, y: root.y - d.y })));
    let heading = inward ? atan2(inward.y, inward.x) + (random.next() - .5) * 1.5 : random.next() * Math.PI * 2;
    let tip = { x: (root.x + .35 + random.next() * .3) * size, y: (root.y + .35 + random.next() * .3) * size };
    let previous = 0;
    const length = random.int(5, 12), kink = random.int(2, 5);
    for (let step = 0; step < length && piles < target; step++) {
      if (step === kink) heading += (random.next() < .5 ? -1 : 1) * (.6 + random.next() * .7);
      const piece = random.next() < .095 ? 'tall' : step && cells.length >= 36 && random.next() < .18 ? 'large-heap' : 'heap';
      const scale = size * (.78 + random.next() * .24);
      const diameter = piece === 'large-heap' ? 2 * scale : piece === 'tall' ? .66 * scale : scale;
      const variant = random.int(0, 2);
      const angle = random.next() * Math.PI * 2;
      const stride = (previous + diameter) * .54;
      let placed = false;
      for (const bend of step ? [0, .48, -.48] : [0]) {
        const direction = heading + bend;
        const centre = step ? { x: tip.x + cos(direction) * stride, y: tip.y + sin(direction) * stride } : tip;
        const element = salvageAt(`refuse-${piece}-${piles + 1}`, piece, variant, centre, angle, scale);
        if (!place(element, step ? 0 : size * .8)) continue;
        if (!step) groups++;
        if (piece !== 'tall') shoulders.push({ centre, diameter, direction });
        if (piece === 'tall') tall++;
        tip = centre;
        previous = diameter;
        heading = direction + (random.next() - .5) * .52;
        placed = true;
        break;
      }
      if (!placed) break;
    }
  }
  // Thicken a few bends after establishing the long runs. A small discard
  // catches against the flank without steering the next main pile.
  const extras = Math.floor(piles / 6);
  for (const { centre, diameter, direction } of random.shuffle(shoulders).slice(0, extras)) {
    const angle = direction + (random.next() < .5 ? -1 : 1) * (1.2 + random.next() * .7);
    const scale = (.5 + random.next() * .25) * size;
    const distance = (diameter + scale) * .53;
    const point = { x: centre.x + cos(angle) * distance, y: centre.y + sin(angle) * distance };
    place(salvageAt(`flank-${piles}`, 'heap', random.int(0, 2), point, angle, scale));
  }
  // A clipped or single-cell lot may have room for just a small discard.
  if (!piles && target) for (const { x, y } of candidates) {
    const centre = { x: (x + .5) * size, y: (y + .5) * size };
    const element = salvageAt('refuse-heap-1', 'heap', random.int(0, 2), centre, random.next() * Math.PI, .64 * size);
    if (place(element)) return { piles: 1, groups: 1, tall: 0 };
  }
  return { piles, groups, tall };
}
