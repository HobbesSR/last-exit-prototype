/** Map-wide admission of builder-authored hazard sites (14, 17.2.6 M22). */
import { reachLimit } from '../shared/config/reach.ts';
import { itemRoll, siteMix } from '../shared/loot-tiers.ts';
import type { BaseGenerationContext } from '../shared/map/context.ts';
import { trunkFace, TRUNK_SPILL_OFFSET } from '../shared/map/trunk.ts';
import { hypot } from '../shared/math.ts';
import { EXPLOSIVE_BARREL_BODY } from '../shared/physics/types.ts';
import { bounds } from '../shared/shape.ts';
import { contentSizes, defaultContent } from '../shared/simulation/content.ts';
import { MOVEMENT_SPEED } from '../shared/movement.ts';
import type { Box, MatchContent, SensorId, TrapId, TrapKind, Vec2 } from '../shared/types.ts';
import { hazardCoverage } from './hazard-coverage.ts';
import type { BuiltMap, HazardSite } from './kernel/contract.ts';
import { builtMapFrame } from './micro/adapter.ts';
import { FLAME_RESERVE, lootSpace, MINE_RESERVE, SENSOR_REACH, TRAP_SPACING } from './micro/hazards.ts';
import type { RegionElement } from './micro/types.ts';

export interface HazardDecision {
  region: string;
  site: HazardSite;
  mix: number;
  /** `coverage`: it would guard too little. `share`: the map has enough of its kind. */
  outcome: 'placed' | 'reserve' | 'frequency' | 'coverage' | 'spacing' | 'share';
}

/** Provisional frequency and severity curves. Distant mixes favour sustained fire and mines.
 * Rolls are keyed to each emplacement, independent of loot, other sites and the match RNG. */
function frequency(kind: HazardSite['kind'], mix: number): number {
  switch (kind) {
    case 'explosive-barrel': return 0.55 + 0.08 * mix;
    case 'turret': return 0.40 + 0.12 * mix;
    case 'mine': return 0.40 + 0.12 * mix;
    case 'spider': return 0.30 + 0.07 * mix;
    // True chokes are scarce, so most of those found are used.
    case 'flame': return 0.65 + 0.07 * mix;
    case 'sensor': return 0.20 + 0.10 * mix;
  }
}

/** What share of a map's traps each kind aims for (14). Spiders never pass theirs. Another kind may, when the rest run out of sites.
 * The scarcest come first, to win ties for ground. */
const SHARES: readonly (readonly [TrapKind, number])[] = [['flame', 0.3], ['turret', 0.3], ['mine', 0.3], ['spider', 0.1]];

function separation(a: HazardSite, b: HazardSite): number {
  // Keep the original mount spacing even when directional cones overlap.
  if (a.kind === 'sensor' || b.kind === 'sensor') return a.kind === b.kind ? 2 * SENSOR_REACH : 60;
  if (a.kind === 'explosive-barrel' || b.kind === 'explosive-barrel') return 192;
  if (a.kind === 'turret' && b.kind === 'turret') return 800;
  return TRAP_SPACING;
}

/** A room can tune reach and bodies independently of the builders. A larger trigger,
 * firing sector or barrel cannot use ground the local route proof didn't reserve.
 * The two extreme points of a flame sector are farthest from the forward centre
 * (or the nozzle itself is closer to the rim, which always fits). */
function coreDistances(content: MatchContent): Record<HazardSite['kind'], number | undefined> {
  const { mine, turret, spider, flame } = content.traps, barrel = content.explosiveBarrel;
  const { contestant, gladiator } = contentSizes(content);
  const hurt = Math.max(contestant.hurt, gladiator.hurt);
  const reach = (distance: number) => reachLimit(distance, content.reaches.basis, hurt);
  // 14's 850 minimum, including a transit landing up to 24 four-unit rings off centre.
  const reserve = (range: number) => Math.max(850, 96 + range);
  const r = reach(flame.range), { offset, radius } = FLAME_RESERVE;
  const fits = r * r + offset * offset - 2 * r * offset * flame.cone <= radius * radius;
  // A jet may cover the only way through, so it must rest long enough to run its whole reach twice over.
  const passable = flame.warnAt * MOVEMENT_SPEED.contestant >= 2 * r;
  return {
    sensor: reserve(SENSOR_REACH),
    mine: reach(mine.trigger) <= MINE_RESERVE ? reserve(reach(mine.blast)) : undefined,
    flame: fits && passable ? reserve(r) : undefined,
    'explosive-barrel': barrel && barrel.radius <= EXPLOSIVE_BARREL_BODY.radius ? reserve(barrel.blastRadius + hurt) : undefined,
    turret: reserve(Math.max(reach(turret.range), turret.speed * turret.life + Math.max(contestant.hit, gladiator.hit))),
    spider: reserve(Math.max(reach(spider.acquire), spider.leash + reach(spider.grapple))),
  };
}

/** The site, all reservations and a smooth tier `field` use the common brief frame. Without a field, the loot mix uses the live frame. */
export function resolveHazards(seed: number | string, built: BuiltMap<RegionElement>, content: MatchContent = defaultContent(), field?: Box): HazardDecision[] {
  if (!built.regions.some(r => r.hazardSites?.length)) return [];
  const distances = coreDistances(content);
  const { width, height, origin } = builtMapFrame(built);
  const graded = { width, height, tierField: field && { ...field, x: field.x + origin.x, y: field.y + origin.y } };
  const protectedSites = built.regions.flatMap(r => r.coreElements);
  const loot: Vec2[] = built.regions.flatMap(r => r.loot);
  for (const region of built.regions) for (const e of region.elements) for (const part of e.template.parts) {
    if (part.part === 'prop') loot.push({ x: e.x + part.x, y: e.y + part.y });
    if (part.part !== 'obstacle' || part.interaction?.kind !== 'trunk' || !part.interaction.table) continue;
    const box = bounds(part.shape), face = trunkFace(box, part.interaction.side);
    loot.push({ x: e.x + box.x + box.w / 2 + face.x + face.normal.x * TRUNK_SPILL_OFFSET,
      y: e.y + box.y + box.h / 2 + face.y + face.normal.y * TRUNK_SPILL_OFFSET });
  }
  const offers = built.regions.flatMap(r => (r.hazardSites ?? []).map(site => {
    const key = `hazard/${seed}/${r.brief.id}/${site.kind}/${site.x},${site.y}`;
    const mix = siteMix(graded, r.brief.seed, { id: key, x: site.x + origin.x, y: site.y + origin.y });
    return { region: r.brief.id, site, mix, roll: itemRoll(r.brief.seed, key), priority: itemRoll(r.brief.seed, key + '/order') };
  }));
  // Contest neutral ground in seeded order, independent of the order regions were assembled in.
  offers.sort((a, b) => a.priority - b.priority || a.site.x - b.site.x || a.site.y - b.site.y
    || (a.site.kind < b.site.kind ? -1 : a.site.kind > b.site.kind ? 1 : 0));
  const placed: HazardSite[] = [], coverage = hazardCoverage(built), range = content.traps.turret.range;
  const distance = (a: Vec2, b: Vec2) => hypot(a.x - b.x, a.y - b.y);
  const decisions = offers.map(({ region, site, mix, roll, priority }) => {
    const minimum = distances[site.kind];
    const reserved = minimum === undefined
      || protectedSites.some(p => distance(p, site) < (p.kind === 'spawn' ? Math.max(2500, minimum) : minimum))
      || loot.some(p => distance(p, site) < lootSpace(site.kind));
    const refused = reserved ? 'reserve' as const : roll >= frequency(site.kind, mix) ? 'frequency' as const : undefined;
    const covers = refused ? undefined : coverage(site, range);
    const decision: HazardDecision = { region, site, mix, outcome: refused ?? (covers === undefined ? 'coverage' : 'share') };
    // The seeded order breaks near ties, so the same kind of corner isn't always the one that is trapped.
    return { decision, rank: (covers ?? 0) + 0.25 * (1 - priority) };
  });
  const waiting = (kind: HazardSite['kind']) => decisions.filter(d => d.decision.site.kind === kind && d.decision.outcome === 'share')
    .sort((a, b) => b.rank - a.rank).map(d => d.decision);
  const place = (decision: HazardDecision): boolean => {
    const { site } = decision, crowded = placed.some(p => distance(p, site) < separation(site, p));
    decision.outcome = crowded ? 'spacing' : 'placed';
    if (!crowded) placed.push(site);
    return !crowded;
  };
  waiting('explosive-barrel').forEach(place);
  // Whichever kind is furthest behind its share takes its best remaining site.
  const kinds = SHARES.map(([kind, share]) => ({ kind, share, count: 0, sites: waiting(kind) }));
  for (;;) {
    const total = kinds.reduce((sum, k) => sum + k.count, 0);
    const [next] = kinds.filter(k => k.sites.length && (k.kind !== 'spider' || k.count < Math.max(1, k.share * (total + 1))))
      .sort((a, b) => a.count / a.share - b.count / b.share);
    if (!next) break;
    if (place(next.sites.shift()!)) next.count++;
  }
  waiting('sensor').forEach(place);
  return decisions.map(d => d.decision);
}

/** Stamp after all non-hazard ids. Changing a curve can't renumber an obstacle, gate or
 * item, and a rejected site never takes a number from the shared generation serial. */
export function placeLiveHazards({ map, nextId }: BaseGenerationContext, built: BuiltMap<RegionElement>, origin: Vec2,
  content: MatchContent, field?: Box): void {
  const tuning = content.traps;
  for (const { site, outcome } of resolveHazards(map.seed, built, content, field)) {
    if (outcome !== 'placed') continue;
    const x = site.x + origin.x, y = site.y + origin.y;
    if (site.kind === 'explosive-barrel') {
      (map.physicsProps ??= []).push({ id: nextId('prop-'), x, y, profile: site.kind });
      continue;
    }
    if (site.kind === 'sensor') {
      map.sensors.push({ id: nextId('sensor-') as SensorId, x, y });
      continue;
    }
    const offset = Math.floor(itemRoll(map.seed, `hazard-phase/${x},${y}`) * tuning.flame.cycle);
    map.traps.push({ id: nextId('trap-') as TrapId, kind: site.kind, x, y, homeX: x, homeY: y,
      heading: site.heading, offset, cooldown: tuning.turret.cooldown, spent: false });
  }
}
