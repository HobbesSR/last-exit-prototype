import { clearLamp, lamp, moodLights } from '../mood.ts';
import { hypot } from '../../../shared/math.ts';
import { bounds, rect } from '../../../shared/shape.ts';
import type { ColourName } from '../../../shared/appearance-names.ts';
import type { Shape } from '../../../shared/shape.ts';
import type { Box, BuildingAppearance, ObstacleAppearance, ObstacleKind, Vec2 } from '../../../shared/types.ts';
import {
  type BuildingObserver, createAccessMask, createFillMask, elementShapes, shapesOverlap,
  placedElements, hunterClearance, portalApproaches, validatePortalReach, createSketch,
  regionNotablePoints, sketchBandClear, sketchBandShapes, type Portal, type RegionBrief,
  type RegionElement,
} from '../sdk.ts';
import { HOUSE, type HouseParams } from '../placeables/house.ts';

type Axis = 'x' | 'y';
type Span = { low: number; high: number; count: number };
type Cut = { axis: Axis; at: number; low: number; high: number; centre: number; neck: boolean; balance: number; midpointDistance: number };

const HALF_GATE = 1.25;
const HALF_LINE = 0.375;
const LANE_REACH = 2;
/** How far a searchlight at the gate reaches and how wide it falls, in cells. */
const BEAM = { reach: 11, wide: 6 };
const RAIL: ObstacleAppearance = { material: 'coolConcrete', weathered: true };
const GATE_MARKER: ObstacleAppearance = { material: 'dirtyCream', focalRim: { side: 'N', color: 'sodiumAmber' } };
const NO_CROSSING = { crossingGate: 0, crossingNeck: 0, barriers: 0 };

const across = (axis: Axis): Axis => axis === 'x' ? 'y' : 'x';
const point = (axis: Axis, u: number, v: number): Vec2 => axis === 'x' ? { x: u, y: v } : { x: v, y: u };
const boxAt = (axis: Axis, u: number, v: number, du: number, dv: number): Box => axis === 'x'
  ? { x: u, y: v, w: du, h: dv } : { x: v, y: u, w: dv, h: du };
const worldBox = ({ x, y, w, h }: Box, size: number) => rect(x * size, y * size, w * size, h * size);

function spans(cells: readonly RegionBrief['cells'][number][], axis: Axis): Map<number, Span> {
  const result = new Map<number, Span>();
  for (const cell of cells) {
    const u = cell[axis], v = cell[across(axis)], span = result.get(u);
    if (span) {
      span.low = Math.min(span.low, v);
      span.high = Math.max(span.high, v + 1);
      span.count++;
    } else result.set(u, { low: v, high: v + 1, count: 1 });
  }
  return result;
}

function portalSpan(portal: Portal, axis: Axis): [number, number] {
  const low = portal[axis], extendsAlongAxis = portal.axis === (axis === 'x' ? 'h' : 'v');
  return [low, low + (extendsAlongAxis ? portal.length : 0)];
}

function cuts(brief: RegionBrief, access: ReturnType<typeof createAccessMask>): Cut[] {
  const candidates: Cut[] = [];
  const necks = regionNotablePoints(brief).filter(mark => mark.kind === 'neck');
  for (const axis of ['x', 'y'] as const) {
    const other = across(axis), ownership = spans(brief.cells, axis), usable = spans(access.cells, axis);
    const portals = brief.portals.map(portal => portalSpan(portal, axis));
    const middle = (Math.min(...ownership.keys()) + Math.max(...ownership.keys()) + 1) / 2;
    for (const [column, { low, high, count }] of ownership) {
      // Every path in the SDK access domain must cross this plane within this single span.
      // Context beyond either end, or another branch in the same plane, invalidates the cut.
      if (count !== high - low || usable.get(column)?.count !== count || high - low < 3) continue;
      const at = column + 0.5;
      const before = portals.filter(([, end]) => end < at - HALF_LINE).length;
      const after = portals.filter(([start]) => start > at + HALF_LINE).length;
      if (!before || !after || before + after !== portals.length) continue;
      const neck = necks.find(mark => mark.span[0][axis] === at * brief.cellSize && mark.span[1][axis] === at * brief.cellSize);
      const centre = neck ? neck.point[other] / brief.cellSize : (low + high) / 2;
      candidates.push({ axis, at, low, high, centre, neck: !!neck, balance: Math.min(before, after), midpointDistance: Math.abs(at - middle) });
    }
  }
  return candidates.sort((a, b) => (a.high - a.low) - (b.high - b.low) || Number(b.neck) - Number(a.neck)
    || b.balance - a.balance || a.midpointDistance - b.midpointDistance
    || Number(a.axis === 'y') - Number(b.axis === 'y') || a.at - b.at || a.low - b.low);
}

function obstacle(label: string, box: Box, size: number, kind: ObstacleKind, appearance: ObstacleAppearance): RegionElement {
  const x = box.x * size, y = box.y * size, w = box.w * size, h = box.h * size;
  return { label, x, y, template: { w, h, parts: [{ part: 'obstacle', kind, shape: rect(0, 0, w, h), appearance }] } };
}

/**
 * The checkpoint's layout (#1662, adopted in #1656): a gated line across the region's narrowest
 * full cut, with the post beside the gate. `keepClear` is what later passes must leave standing
 * clear: the portal thresholds, the gate lane and the post with its doorstep.
 */
export function buildCheckpointCrossing(brief: RegionBrief, appearance: BuildingAppearance, observe?: BuildingObserver) {
  const fill = createFillMask(brief), access = createAccessMask(brief), size = brief.cellSize;
  const thresholds = portalApproaches(brief, 'Checkpoint crossing');
  const elements: RegionElement[] = [];
  const collision = (placed: readonly RegionElement[]) => placed.flatMap(element => elementShapes(element));
  const holds = (placed: readonly RegionElement[]) => validatePortalReach({ ...brief, blockers: collision(placed) }).valid;
  const clear = (box: Box, reserved: readonly Shape[]) => {
    const footprint = worldBox(box, size);
    return fill.contains(footprint) && !reserved.some(shape => shapesOverlap(shape, footprint));
  };

  function addPost(anchor: Vec2, reserved: readonly Shape[], cut?: Cut) {
    const axis = cut?.axis ?? 'x', other = across(axis);
    for (const side of [4, 3]) {
      const sites = fill.cells.map(({ x, y }) => ({ x, y, w: side, h: side }))
        .map(box => ({ box, distance: hypot(box.x + side / 2 - anchor.x, box.y + side / 2 - anchor.y) }))
        .filter(({ box, distance }) => (!cut || distance <= 9) && clear(box, reserved))
        .sort((a, b) => a.distance - b.distance);
      for (const { box } of sites) {
        // Put the window toward the lane and the booth entrance on its outer flank.
        const low = box[other] + side / 2 < anchor[other];
        const door: HouseParams['door'] = other === 'x' ? low ? 'W' : 'E' : low ? 'N' : 'S';
        const post = HOUSE.build({ w: side, h: side, door, spaces: 1, seed: 0, appearance }, size);
        if ('refused' in post) continue;
        const doorsteps = post.demand.clear.map(step => ({ ...step, x: box.x + step.x, y: box.y + step.y }));
        if (doorsteps.some(step => !clear(step, reserved))) continue;
        const [element] = placedElements(post, 'checkpoint-post-1', box.x, box.y, size) as [RegionElement];
        if (!holds([...elements, element])) continue;
        elements.push(element);
        const { design, allocation, realization } = post.details;
        observe?.({ label: element.label, origin: { x: element.x, y: element.y }, cellSize: size, design, allocation, realization });
        return { footprint: [box, ...doorsteps].map(area => worldBox(area, size)), low };
      }
    }
  }

  for (const cut of brief.portals.length >= 2 ? cuts(brief, access) : []) {
    const { axis, at, low, high, centre } = cut;
    const gateLow = centre - HALF_GATE, gateHigh = centre + HALF_GATE;
    if (gateLow <= low || gateHigh >= high) continue;
    const inWorld = (u: number, v: number) => point(axis, u * size, v * size);
    const sketch = createSketch([
      { kind: 'polyline', points: [inWorld(at, low), inWorld(at, high)] },
      { kind: 'band', points: [inWorld(at - LANE_REACH, centre), inWorld(at + LANE_REACH, centre)],
        width: 2 * hunterClearance(size), purpose: 'keep-clear' },
      { kind: 'point', point: inWorld(at, centre) },
    ]);
    const [line, lane, anchor] = sketch.primitives;
    if (line?.kind !== 'polyline' || lane?.kind !== 'band' || anchor?.kind !== 'point') continue;
    const [start, end] = line.points;
    const railBoxes = [boxAt(axis, at - HALF_LINE, start![across(axis)] / size, 2 * HALF_LINE, gateLow - low),
      boxAt(axis, at - HALF_LINE, gateHigh, 2 * HALF_LINE, end![across(axis)] / size - gateHigh)];
    if (!railBoxes.every(box => clear(box, thresholds))) continue;
    const rails = railBoxes.map((box, i) => obstacle(`checkpoint-crossing-line-${i + 1}`, box, size, 'window', RAIL));
    if (!sketchBandClear(lane, access, collision(rails)) || !holds(rails)) continue;
    elements.push(...rails);
    const laneClear = [...thresholds, ...sketchBandShapes(lane)];
    const post = addPost({ x: anchor.point.x / size, y: anchor.point.y / size }, [...laneClear, ...collision(rails)], cut);
    if (!post) {
      elements.length = 0;
      continue;
    }

    const reserved = [...laneClear, ...post.footprint];
    const addDressing = (label: string, box: Box, kind: ObstacleKind, appearance: ObstacleAppearance) => {
      if (!clear(box, [...reserved, ...collision(elements)])) return;
      const element = obstacle(label, box, size, kind, appearance);
      if (holds([...elements, element])) elements.push(element);
    };
    // Short approach lanes lead into the gate. Keep the booth and its doorstep clear.
    for (const approach of ['before', 'after'] as const) for (const side of ['low', 'high'] as const) {
      const box = boxAt(axis, at + (approach === 'before' ? -4 : 1.25), centre + (side === 'low' ? -2.25 : 1.75), 2.75, 0.5);
      addDressing(`checkpoint-crossing-approach-${approach}-${side}`, box, 'window', GATE_MARKER);
    }
    // Keep supplies grouped by the crossing rather than scattering cover across both yards.
    const supplies = centre + (post.low ? 3.25 : -4.75);
    addDressing('checkpoint-crossing-supplies', boxAt(axis, at - 2.5, supplies, 1, 1.5), 'crate', { material: 'oxidizedMetal' });
    // Two searchlights on the gate throw one colour to each side of the line, and the post's lamp is on.
    const gate = point(axis, at, centre), beam = (out: 'before' | 'after', tint: ColourName) => clearLamp(brief, elements, { tint, intensity: 0.45, brightness: 1.8,
      shape: lamp(gate.x, gate.y, axis === 'x' ? out === 'before' ? 'W' : 'E' : out === 'before' ? 'N' : 'S', BEAM.reach, BEAM.wide, 0.25) });
    elements.push(...moodLights(brief, () => {
      const booth = post.footprint[0] && bounds(post.footprint[0]);
      return [...beam('before', 'signalCyan'), ...beam('after', 'sodiumAmber'),
        ...(booth ? [{ shape: { x: booth.x / size, y: booth.y / size, w: booth.w / size, h: booth.h / size }, tint: 'prizeGold', intensity: 0.4, brightness: 1.3, edge: 0, indoor: true } as const] : [])];
    }));
    return { elements, keepClear: reserved, manifest: { crossingGate: 1, crossingNeck: Number(cut.neck), barriers: rails.length, posts: 1 } };
  }

  const { x, y, w, h } = fill.bounds;
  const post = addPost({ x: (x + w / 2) / size, y: (y + h / 2) / size }, thresholds);
  return { elements, keepClear: [...thresholds, ...post?.footprint ?? []], manifest: { ...NO_CROSSING, posts: Number(!!post) } };
}
