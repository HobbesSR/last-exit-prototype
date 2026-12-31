/** What a trap would cover if it stood at an offered site (14). Everything is in the common brief frame. */
import { passesSight } from '../shared/obstacle-types.ts';
import { atan2, cos, hypot, sin } from '../shared/math.ts';
import { edgesOf, rect, transform } from '../shared/shape.ts';
import type { Vec2 } from '../shared/types.ts';
import type { BuiltMap, HazardSite } from './kernel/contract.ts';
import { sealedShapes } from './micro/sealed.ts';
import type { RegionElement } from './micro/types.ts';

const BUCKET = 240;
/** Rays round a turret, and the furthest a passage is measured to either side. It is past a choke's width, so ground open on one side never passes for one. */
const RAYS = 24, SIDE = 400;
/** The least share of the ground in its range that a turret should see. It hangs beside a wall, so half is about the most. */
const LEAST_VIEW = 0.2;
/** A passage no wider than this is a choke: a jet fills it, and a mine in it is hard to walk round. */
export const CHOKE = 320;
/** The length of a jet's way that must be a choke, checked at a step too short to hide an opening a body fits. Past it the way may flare out. */
export const CHOKE_LENGTH = 200, CHOKE_STEP = 10;
/** How near a mine counts as guarding a case it has a clear line to. */
const GUARDS_CASE = 150;

interface Wall { a: Vec2; b: Vec2; sight: boolean }
export type Coverage = (site: HazardSite, turretRange: number) => number | undefined;

/** Scores an offer from 0 to 1, or gives nothing when the site covers too little for its kind. */
export function hazardCoverage(built: BuiltMap<RegionElement>): Coverage {
  const size = built.cellSize, buckets = new Map<string, Wall[]>(), ground = new Set<string>();
  const add = (wall: Wall) => {
    const [x0, x1] = [Math.min(wall.a.x, wall.b.x), Math.max(wall.a.x, wall.b.x)], [y0, y1] = [Math.min(wall.a.y, wall.b.y), Math.max(wall.a.y, wall.b.y)];
    for (let x = Math.floor(x0 / BUCKET); x <= Math.floor(x1 / BUCKET); x++) for (let y = Math.floor(y0 / BUCKET); y <= Math.floor(y1 / BUCKET); y++) {
      const key = `${x},${y}`, walls = buckets.get(key);
      if (walls) walls.push(wall); else buckets.set(key, [wall]);
    }
  };
  for (const region of built.regions) {
    for (const { x, y } of region.brief.cells) ground.add(`${x},${y}`);
    for (const shape of sealedShapes(region)) for (const edge of edgesOf(shape)) add({ ...edge, sight: false });
    for (const e of region.elements) for (const part of e.template.parts) {
      const shape = part.part === 'obstacle' ? transform(part.shape, e.x, e.y)
        : part.part === 'gate' ? rect(e.x + part.x - part.w / 2, e.y + part.y - part.h / 2, part.w, part.h) : undefined;
      if (shape) for (const edge of edgesOf(shape)) add({ ...edge, sight: part.part === 'obstacle' && passesSight(part.kind) });
    }
  }
  const cases = built.regions.flatMap(r => r.loot.filter(l => l.kind));

  /** The open distance from `p` towards `angle`, up to `most`. Eyes pass what they can see over. Feet stop at everything. */
  const open = (p: Vec2, angle: number, most: number, eyes: boolean): number => {
    const dx = cos(angle), dy = sin(angle);
    let nearest = most;
    let x = Math.floor(p.x / BUCKET), y = Math.floor(p.y / BUCKET);
    /** How far along the ray it leaves this column, and this row. */
    const column = () => dx ? ((x + (dx > 0 ? 1 : 0)) * BUCKET - p.x) / dx : Infinity;
    const row = () => dy ? ((y + (dy > 0 ? 1 : 0)) * BUCKET - p.y) / dy : Infinity;
    for (let entered = 0; entered < nearest;) {
      for (const { a, b, sight } of buckets.get(`${x},${y}`) ?? []) {
        if (eyes && sight) continue;
        const ex = b.x - a.x, ey = b.y - a.y, turn = dx * ey - dy * ex;
        if (Math.abs(turn) < 1e-9) continue;
        const ax = a.x - p.x, ay = a.y - p.y, along = (ax * ey - ay * ex) / turn, share = (ax * dy - ay * dx) / turn;
        if (along >= 0 && along < nearest && share >= 0 && share <= 1) nearest = along;
      }
      entered = Math.min(column(), row());
      if (column() <= row()) x += Math.sign(dx); else y += Math.sign(dy);
    }
    // Ground beyond the map is not an open gap.
    for (let at = size; at < nearest; at += size) if (!ground.has(`${Math.floor((p.x + dx * at) / size)},${Math.floor((p.y + dy * at) / size)}`)) return at;
    return nearest;
  };
  const width = (p: Vec2, angle: number) => open(p, angle, SIDE, false) + open(p, angle + Math.PI, SIDE, false);

  return (site, turretRange) => {
    switch (site.kind) {
      case 'turret': {
        let seen = 0;
        for (let i = 0; i < RAYS; i++) seen += open(site, i * 2 * Math.PI / RAYS, turretRange, true) ** 2;
        const view = seen / (RAYS * turretRange ** 2);
        return view < LEAST_VIEW ? undefined : view;
      }
      case 'flame': {
        // Its widest point, so a jet between two crates that anyone can walk round is no choke.
        let across = 0;
        for (let at = CHOKE_STEP; at <= CHOKE_LENGTH && across <= CHOKE; at += CHOKE_STEP) across = Math.max(across, width(
          { x: site.x + at * cos(site.heading), y: site.y + at * sin(site.heading) }, site.heading + Math.PI / 2));
        return across > CHOKE ? undefined : 1 - across / (2 * SIDE);
      }
      case 'mine': {
        const tightest = Math.min(...[0, 1, 2, 3].map(i => width(site, i * Math.PI / 4)));
        const guards = cases.some(c => {
          const away = hypot(c.x - site.x, c.y - site.y);
          return away <= GUARDS_CASE && open(site, atan2(c.y - site.y, c.x - site.x), away, false) >= away;
        });
        return guards ? 0.9 : tightest > CHOKE ? undefined : 1 - tightest / (2 * SIDE);
      }
      default: return 0.5;
    }
  };
}
