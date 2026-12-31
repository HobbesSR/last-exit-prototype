/** Map-wide admission of builder-authored hazard sites (14, 17.2.6 M22). */
import { reachLimit } from '../shared/config/reach.ts';
import { itemRoll, siteMix } from '../shared/loot-tiers.ts';
import type { BaseGenerationContext } from '../shared/map/context.ts';
import { trunkFace, TRUNK_SPILL_OFFSET } from '../shared/map/trunk.ts';
import { hypot } from '../shared/math.ts';
import { EXPLOSIVE_BARREL_BODY } from '../shared/physics/types.ts';
import { bounds } from '../shared/shape.ts';
import { contentSizes, defaultContent } from '../shared/simulation/content.ts';
import type { Box, MatchContent, TrapId, Vec2 } from '../shared/types.ts';
import type { BuiltMap, HazardSite } from './kernel/contract.ts';
import { builtMapFrame } from './micro/adapter.ts';
import { FLAME_RESERVE, lootSpace, MINE_RESERVE, TRAP_SPACING } from './micro/hazards.ts';
import type { RegionElement } from './micro/types.ts';

export interface HazardDecision {
  region: string;
  site: HazardSite;
  mix: number;
  outcome: 'placed' | 'reserve' | 'frequency' | 'spacing';
}

/** Provisional frequency and severity curves. Distant mixes favour sustained fire and mines.
 * Rolls are keyed to each emplacement, independent of loot, other sites and the match RNG. */
function frequency(kind: HazardSite['kind'], mix: number): number {
  switch (kind) {
    case 'explosive-barrel': return 0.55 + 0.08 * mix;
    case 'turret': return 0.40 + 0.12 * mix;
    case 'mine': return 0.40 + 0.12 * mix;
    case 'spider': return 0.30 + 0.07 * mix;
    case 'flame': return 0.40 + 0.12 * mix;
  }
}

function separation(a: HazardSite, b: HazardSite): number {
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
  return {
    mine: reach(mine.trigger) <= MINE_RESERVE ? reserve(reach(mine.blast)) : undefined,
    flame: fits ? reserve(r) : undefined,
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
  const placed: HazardSite[] = [];
  return offers.map(({ region, site, mix, roll }): HazardDecision => {
    const distance = (p: Vec2) => hypot(p.x - site.x, p.y - site.y);
    const minimum = distances[site.kind];
    const reserved = minimum === undefined
      || protectedSites.some(p => distance(p) < (p.kind === 'spawn' ? Math.max(2500, minimum) : minimum))
      || loot.some(p => distance(p) < lootSpace(site.kind));
    const outcome = reserved ? 'reserve' : roll >= frequency(site.kind, mix) ? 'frequency'
      : placed.some(p => distance(p) < separation(site, p)) ? 'spacing' : 'placed';
    if (outcome === 'placed') placed.push(site);
    return { region, site, mix, outcome };
  });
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
    const offset = Math.floor(itemRoll(map.seed, `hazard-phase/${x},${y}`) * tuning.flame.cycle);
    map.traps.push({ id: nextId('trap-') as TrapId, kind: site.kind, x, y, homeX: x, homeY: y,
      heading: site.heading, offset, cooldown: tuning.turret.cooldown, spent: false });
  }
}
