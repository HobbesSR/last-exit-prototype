/** Convert a map from the generation chain (51) for live play. Gameplay placement policy belongs here, never in the server. */
import {
  CHAIN_LIBRARIES, bundledLibrary, chainParams, generate, paramValue, withRegionParams, withoutOffParams,
} from './chain.ts';
import { DEFAULT_CELL_SIZE, GAME_ENGINES } from './engines.ts';
import { composeRegions } from './micro/compose.ts';
import { standingClearance } from './micro/metrics.ts';
import { builtMapFrame, builtPlayableArea, stampBuiltMap } from './micro/adapter.ts';
import { addMacroLight, macroLighting } from './macro-light.ts';
import { regionTypeLightFields } from './micro/lighting.ts';
import { placeLiveHazards } from './hazards.ts';
import { tierField as tierFieldBox } from './tier-field.ts';
import { ROOM_PARAMS } from './room-params.ts';
import { createGenerationContext, type LootSpot } from '../shared/map/context.ts';
import { itemRoll } from '../shared/loot-tiers.ts';
import { distance } from '../shared/vector.ts';
import { TRUNK_CLEARANCE_RADIUS, trunkSpill } from '../shared/map/trunk.ts';
import { canOccupy } from '../shared/movement.ts';
import { CONTAINER_BODIES, checkContainerIds, trunkContainers } from '../shared/simulation/containers.ts';
import { contentSizes, defaultActorSizes, defaultContent } from '../shared/simulation/content.ts';
import { itemCatalogue } from '../shared/simulation/item-catalogue.ts';
import { rollLoot } from '../shared/simulation/loot-tables.ts';
import type { LootScheduleName } from '../shared/simulation/loot-tables.ts';
import { MAX_ARENA_SEED, isArenaSeed } from '../shared/simulation/rules.ts';
import { firstDifference } from './micro/difference.ts';
import { regionResultContent } from './kernel/contract.ts';
import { buildPortalGraph } from './navigation.ts';
import { attachPortalGraph } from '../shared/navigation/portal-graph.ts';
import type { ArenaEdgeName, ChainMap, ChainParams, TierFieldName } from './macro/src/chain/types.ts';
import type { ChainLibrary } from './macro/src/chain/library.ts';
import { CONTAINER_FOOTPRINTS } from './kernel/contract.ts';
import type { BuiltMap, LootSite, RegionElement } from './micro/types.ts';
import type { Box, ChargerId, Container, ContainerId, GameMap, ItemKind, LightingAppearance, MatchContent, NodeId, StationId, Vec2 } from '../shared/types.ts';

/** Names live placement policy without changing the chain library or strategies. */
const LIVE_MAP_VERSION = 'chain-live-18';
/** Departure's exits: each is one slot, so three exits hold the three escapes (F-03, 17.8). */
const LIVE_EXIT_COUNT = 3;
const TRANSIT_STATION_COUNT = 6;
/** Clearance used to validate the fixed facilities in a live map. */
export const LIVE_FACILITY_CLEARANCE = Object.freeze({ charger: 24, warp: 25 });

/** A map's size in tile zones. */
export interface ZoneSize { zoneWidth: number; zoneHeight: number }

/** The sizes a room can be created at: the ones a library is authored for (51), smallest first. */
export const LIVE_ZONE_SIZES: readonly ZoneSize[] = Object.freeze(CHAIN_LIBRARIES.map(({ zoneWidth, zoneHeight }) => Object.freeze({ zoneWidth, zoneHeight })));
/** The size a caller that names none gets: the quickest to build, for tests and tools. */
export const DEFAULT_LIVE_ZONE_SIZE: ZoneSize = LIVE_ZONE_SIZES[0]!;
/** The size the game server opens a room at when none is named: the one the kits and their 15 contestants are tuned for (12.1). */
export const GAME_ZONE_SIZE: ZoneSize = LIVE_ZONE_SIZES.find(({ zoneWidth }) => zoneWidth === 24)!;

/** The authored size a request names, or undefined when none is. */
export const liveZoneSize = (size: Partial<ZoneSize>): ZoneSize | undefined =>
  LIVE_ZONE_SIZES.find(({ zoneWidth, zoneHeight }) => zoneWidth === size.zoneWidth && zoneHeight === size.zoneHeight);
/** How a size is written in a request and shown to a player, such as `24x12`. */
export const zoneSizeName = ({ zoneWidth, zoneHeight }: ZoneSize): string => `${zoneWidth}x${zoneHeight}`;

/**
 * The bodies a room's map is checked at (#1982), as chain params. A content set that states its bodies alone gives
 * them, so its map admits its own bodies. One that keeps `legacy` sizes gives none: its map is checked at the default
 * content's sizes. Gladiator routes may use any clearance that fits the reserved start (#2037).
 */
function bodyParams(content: MatchContent): Pick<ChainParams, 'contestantBody' | 'hunterBody'> {
  const { contestant, gladiator } = content.actorPhysics.geometry;
  if (!contestant.legacy && !gladiator.legacy) return { contestantBody: contestant.bodyRadius, hunterBody: gladiator.bodyRadius };
  const sizes = contentSizes(content), shipped = defaultActorSizes();
  if (sizes.contestant.hurt !== shipped.contestant.hurt || sizes.contestant.clearance !== shipped.contestant.clearance)
    throw new Error(`Content ${content.id} requires the default contestant hurt radius and clearance for a legacy map recipe.`);
  const reserved = standingClearance(DEFAULT_CELL_SIZE).hunter;
  if (sizes.gladiator.hurt !== shipped.gladiator.hurt || !(sizes.gladiator.clearance <= reserved))
    throw new Error(`Content ${content.id} requires the default gladiator hurt radius and clearance at most ${reserved} for a legacy map recipe.`);
  return {};
}

/** What can be changed about a live map: parameters handed to every region, and the map's own edge and tier field. A room takes `ROOM_PARAMS` for each one left out. */
export interface LiveRegionParams {
  /** The arena's edge (55, #2225): a chain param, so it changes the map's size and plan, not a builder's brief. */
  arenaEdge?: ArenaEdgeName | undefined;
  /** How loot and danger grade across the zones (14.1): also a chain param, since it is the map's and no builder reads it. */
  tierField?: TierFieldName | undefined;
  /** Region switches (42.100, #2228). A comparison can turn one off. */
  regionYards?: 'on' | 'off' | undefined;
  hazardSites?: 'on' | 'off' | undefined;
  sceneLighting?: 'on' | 'off' | undefined;
  /** Styles by building class (56). */
  buildingStyles?: string | undefined;
  /** Light each region by its type (29.4.2). Drawing only: the regions and the recipe stay the same. */
  regionLight?: boolean | undefined;
}

/** The chain params a room generates with: three exits, each a single slot (F-03), the content's bodies, and the edge and tier field. */
export function liveChainParams(content: MatchContent = defaultContent(), size: ZoneSize = DEFAULT_LIVE_ZONE_SIZE,
  { arenaEdge = ROOM_PARAMS.arenaEdge, tierField = ROOM_PARAMS.tierField }: Pick<LiveRegionParams, 'arenaEdge' | 'tierField'> = {}): ChainParams {
  return chainParams({
    mode: 'game', zoneWidth: size.zoneWidth, zoneHeight: size.zoneHeight, exitCount: LIVE_EXIT_COUNT,
    contestantCount: content.roster.contestants.length, hunterCount: content.roster.gladiators.length,
    ...bodyParams(content), arenaEdge, tierField,
  });
}

/** The library a room builds with: the bundled one with the region parameters applied. */
export function liveLibrary(params: ChainParams, { buildingStyles, regionYards = ROOM_PARAMS.regionYards, hazardSites = ROOM_PARAMS.hazardSites, sceneLighting = ROOM_PARAMS.sceneLighting }: LiveRegionParams = {}): ChainLibrary {
  return withRegionParams(bundledLibrary(params), {
    ...(buildingStyles && { buildingStyles }),
    ...(regionYards === 'on' && { regionYards }),
    ...(hazardSites === 'on' && { hazardSites }),
    ...(sceneLighting === 'on' && { sceneLighting }),
  });
}

/** The chain map a room with this seed is built from. */
export function generateLiveChain(seed: number | string, content: MatchContent = defaultContent(), size: ZoneSize = DEFAULT_LIVE_ZONE_SIZE, regionParams: LiveRegionParams = {}) {
  const params = liveChainParams(content, size, regionParams);
  return generate(seed, params, liveLibrary(params, regionParams), DEFAULT_CELL_SIZE);
}

export function generateLiveMap(
  seed: number,
  content: MatchContent = defaultContent(),
  size: ZoneSize = DEFAULT_LIVE_ZONE_SIZE,
  regionParams: LiveRegionParams = {},
): GameMap {
  const chain = generateLiveChain(seed, content, size, regionParams);
  const built = composeRegions(chain.results), map = liveMapFromBuilt(seed, built, content, macroLighting(chain, builtMapFrame(built).origin), tierFieldBox(chain.layout.params, built.cellSize));
  for (const [name, used] of Object.entries(ROOM_PARAMS)) {
    const value = regionParams[name as keyof typeof ROOM_PARAMS] ?? used;
    if (value !== used) map.generator += `-${name}-${value}`;
  }
  if (regionParams.buildingStyles) map.generator += '-styles';
  if (regionParams.regionLight) {
    const lighting = ((map.appearance ??= {}).lighting ??= {});
    lighting.fields = [...(lighting.fields ?? []), ...regionTypeLightFields(built, builtMapFrame(built).origin)];
    map.generator += '-region-light';
  }
  return map;
}

/** The room seed a chain seed names: the number it spells exactly, when a room accepts it. */
export function liveSeed(seed: string): number | null {
  const n = Number(seed);
  return isArenaSeed(n) && String(n) === seed ? n : null;
}

/**
 * Why a chain map's recipe isn't a room's; empty when it is. A room's seed is a number, so
 * the seed text must be that number as the chain spells it, and the map must state the live
 * params, the room's library with the server's `regionParams`, the game's cell size and the strategies the server runs. This
 * reads only what the map states, so it settles a map just generated from that recipe; a
 * loaded one needs {@link liveMismatch}.
 */
export function liveRecipeMismatch(map: Pick<ChainMap, 'layout' | 'library' | 'cellSize' | 'build'>, content: MatchContent = defaultContent(), regionParams: LiveRegionParams = {}): string[] {
  const reasons: string[] = [], { seed, params } = map.layout;
  if (liveSeed(seed) === null) reasons.push(`the seed ${JSON.stringify(seed)} isn't a room seed: a whole number from 1 to ${MAX_ARENA_SEED}, without leading zeros`);
  const size = liveZoneSize(params);
  if (!size) return [...reasons, `${params.zoneWidth} x ${params.zoneHeight} zones isn't a size a room can use: ${LIVE_ZONE_SIZES.map(zoneSizeName).join(', ')}`];
  const live = liveChainParams(content, size, regionParams);
  // Both sides' keys, compared as values: an opt-in param the room doesn't ask for, such as
  // `starterToolCount`, must be absent or off in the map too (#1678).
  for (const key of new Set([...Object.keys(live), ...Object.keys(params)]) as Set<keyof ChainParams>) {
    const stated = paramValue(params, key), used = paramValue(live, key);
    if (stated !== used) reasons.push(`${key} is ${stated ?? 'absent'}; a room uses ${used ?? 'none'}`);
  }
  if (firstDifference(map.library, liveLibrary(live, regionParams))) reasons.push(`the library isn't the one this server's rooms use`);
  if (map.cellSize !== DEFAULT_CELL_SIZE) reasons.push(`the cell size is ${map.cellSize}; a room uses ${DEFAULT_CELL_SIZE}`);
  if (map.build !== GAME_ENGINES.version) reasons.push(`the regions were built by ${map.build}; a room builds with ${GAME_ENGINES.version}`);
  return reasons;
}

/**
 * Why a chain map isn't the map a room with its seed plays; empty when it is (53 "Play in
 * the game"). Beyond the recipe, the map must be the one its seed generates: a loaded save
 * can keep its seed and recipe and still carry an edited layout or results. This generates
 * the map again to compare, so it costs a generation; a caller already holding the map its seed
 * generates under this recipe may pass it as `fresh` instead (#822).
 */
export function liveMismatch(map: Pick<ChainMap, 'layout' | 'library' | 'cellSize' | 'build' | 'results'>, content: MatchContent = defaultContent(),
  fresh?: Pick<ChainMap, 'layout' | 'results'>, regionParams: LiveRegionParams = {}): string[] {
  const reasons = liveRecipeMismatch(map, content, regionParams);
  if (reasons.length) return reasons;
  fresh ??= generateLiveChain(map.layout.seed, content, liveZoneSize(map.layout.params), regionParams);
  // An optional param stated at its off value is the recipe that leaves it out (#1678): compare the
  // layouts with such params dropped. Compare the generated content of each result.
  const plain = (layout: ChainMap['layout']) => ({ ...layout, params: withoutOffParams(layout.params) });
  const differs = firstDifference(plain(fresh.layout), plain(map.layout), 'layout') ??
    firstDifference(fresh.results.map(regionResultContent), map.results.map(regionResultContent), 'results');
  return differs ? [`the map isn't the one its seed generates (${differs.replace(' rebuilt, ', ' from the seed, ').replace(/ stored$/, ' here')})`] : [];
}

// A first search still means entering a building. Ruins sites are inside surviving rooms
// even where the roof is missing. Use at most one spare site per house or unroofed ruin.
function openingWeapons(rules: MatchContent['searchLoot'], spawns: Vec2[], spots: LootSpot[], sites: LootSite[], ruins: Set<string>) {
  const selected = new Set<number>();
  if (!rules) return selected;
  const guns: Vec2[] = [];
  const candidates: { index: number; room: string; range: number }[] = [];
  for (const [index, spot] of spots.entries()) {
    const { kind, labels } = sites[index]!;
    if (kind === 'starred-case' || labels?.includes('weapon')) guns.push(spot);
    if (kind || labels?.length !== 1 || !['common', 'ammo', 'consumable'].includes(labels[0]!)) continue;
    const room = spot.buildingId ?? spot.nodeId;
    if (!room || (!spot.buildingId && !ruins.has(room))) continue;
    const range = Math.min(...spawns.map(spawn => distance(spot, spawn)));
    if (range <= rules.starterRadius) candidates.push({ index, room, range });
  }
  const searched = new Set<string>();
  for (const { index, room } of candidates.sort((a, b) => a.range - b.range)) {
    if (selected.size >= rules.starterLimit) break;
    const spot = spots[index]!;
    if (searched.has(room) || guns.some(gun => distance(spot, gun) < rules.starterSpacing)) continue;
    searched.add(room);
    selected.add(index);
    guns.push(spot);
  }
  return selected;
}

/** Accept completed region results; keep their geometry and site coordinates authoritative. `light` is what macro's library chose (`macroLighting`), and `field` the smooth tier field, if any (`tier-field.ts`). */
export function liveMapFromBuilt(seed: number, built: BuiltMap<RegionElement>, content: MatchContent = defaultContent(), light: LightingAppearance = {}, field?: Box): GameMap {
  const context = createGenerationContext(seed), { map } = context;
  const { width, height, origin } = builtMapFrame(built);
  map.width = width; map.height = height; map.generator = LIVE_MAP_VERSION;
  if (field) map.tierField = { ...field, x: field.x + origin.x, y: field.y + origin.y };
  map.playableArea = builtPlayableArea(built, origin);
  stampBuiltMap(context, built, origin);
  addMacroLight(map, light, { x: 0, y: 0, w: width, h: height });
  // Navigation's top level, derived here and never saved (22.6).
  attachPortalGraph(map, buildPortalGraph(built, origin));
  const world = (p: Vec2): Vec2 => ({ x: p.x + origin.x, y: p.y + origin.y });
  const sites = built.regions.flatMap(region => region.coreElements.map(site => ({ ...world(site), kind: site.kind, nodeId: region.brief.id as NodeId })));
  const spawns = sites.filter(site => site.kind === 'spawn').map(({ x, y }) => ({ x, y }));
  const hunters = sites.filter(site => site.kind === 'hunter-spawn').map(({ x, y }) => ({ x, y }));
  const exits = sites.filter(site => site.kind === 'exit');
  if (spawns.length !== content.roster.contestants.length || hunters.length !== content.roster.gladiators.length || exits.length !== LIVE_EXIT_COUNT)
    throw new Error(`Live map needs ${content.roster.contestants.length} spawns, ${content.roster.gladiators.length} hunter spawns and ${LIVE_EXIT_COUNT} exits; got ${spawns.length}, ${hunters.length}, ${exits.length}.`);
  // Each start holds the body that uses it. Either role may reach an exit, and content sizes the roles independently,
  // so an exit holds the larger body.
  const sizes = contentSizes(content), larger = Math.max(sizes.contestant.hurt, sizes.gladiator.hurt);
  for (const [label, points, radius] of [['spawn', spawns, sizes.contestant.hurt], ['hunter spawn', hunters, sizes.gladiator.hurt], ['exit', exits, larger]] as const)
    for (const point of points) if (!canOccupy(map, point.x, point.y, radius)) throw new Error(`Live ${label} is obstructed at ${point.x},${point.y}.`);
  map.spawns = spawns; map.hunterSpawns = hunters;
  map.entry = { ...spawns[0]! }; map.exits = exits.map(({ x, y }) => ({ x, y }));
  // The first exit stays `exit` for readers of one point: hunters' fallback start and static drawing.
  map.exit = { ...map.exits[0]! };
  for (const site of sites) {
    if (site.kind === 'charger') {
      if (!canOccupy(map, site.x, site.y, LIVE_FACILITY_CLEARANCE.charger)) throw new Error('Live charger is obstructed.');
      map.chargers.push({ id: context.nextId('charger-') as ChargerId, x: site.x, y: site.y, nodeId: site.nodeId });
    } else if (site.kind === 'warp') {
      if (!canOccupy(map, site.x, site.y, LIVE_FACILITY_CLEARANCE.warp)) throw new Error('Live transit site is obstructed.');
      map.stations.push({ id: context.nextId('rail-') as StationId, x: site.x, y: site.y, nodeId: site.nodeId });
    }
  }
  // Only the dedicated chargers are here yet, so an extra one can't stand in for a missing one.
  if (!map.chargers.length) throw new Error('Live map needs a charger.');
  // A region's extra chargers come after the dedicated ones and the rails, so those keep their ids and order (#1834).
  for (const site of sites) if (site.kind === 'extra-charger') {
    if (!canOccupy(map, site.x, site.y, LIVE_FACILITY_CLEARANCE.charger)) throw new Error('Live extra charger is obstructed.');
    map.chargers.push({ id: context.nextId('charger-') as ChargerId, x: site.x, y: site.y, nodeId: site.nodeId });
  }

  if (map.stations.length !== TRANSIT_STATION_COUNT) throw new Error(`Live map needs ${TRANSIT_STATION_COUNT} authored transit sites.`);
  map.stations.sort((a, b) => a.x - b.x || a.y - b.y);

  // Contestants start unarmed: chain-live-8 retired the starter pistols (17.8, #1677).
  // Every loot site names its schedule (#1468): a container is rolled when opened, a naked spawn point here.
  // stampBuiltMap preserves loot order, so retain site metadata and building ownership by index.
  const lootSites = built.regions.flatMap(region => region.loot);
  const catalogue = itemCatalogue(content);
  const hasTool = catalogue.some(item => item.kind === 'tool');
  const search = catalogue.some(item => item.kind === 'weapon') ? content.searchLoot : undefined;
  const ruins = new Set(built.regions.filter(region => region.brief.type === 'ruins').map(region => region.brief.id));
  const starters = openingWeapons(search, spawns, context.spots, lootSites, ruins);
  const hasBatteryVariants = catalogue.filter(item => item.kind === 'battery').length > 1;
  const containers: Container[] = [];
  for (const [i, spot] of context.spots.entries()) {
    const site = lootSites[i]!;
    const id = site.id ?? `${spot.nodeId ?? 'region'}:loot-${i}`;
    // Independent of the tier and definition draws. Opening or moving another case cannot affect this one.
    const high = site.kind === 'starred-case' && search && itemRoll(seed, JSON.stringify([id, 'star'])) < search.starWeaponChance;
    const starter = starters.has(i);
    const labels = high || starter ? ['weapon'] : [...(site.labels ?? [])];
    const schedule = high ? 'high' : starter ? 'starter' : site.table as LootScheduleName;
    if (site.kind !== undefined) {
      if (site.kind === 'starred-case' && !high && hasTool && !labels.includes('tool')) labels.push('tool');
      // Builders reserved the kind's authored footprint, not the body (#1535); a body that outgrew it needs a new footprint.
      // Both are compared unturned: a turn rotates the body and the footprint together (#1798).
      const { hx, hy } = CONTAINER_BODIES[site.kind], footprint = CONTAINER_FOOTPRINTS[site.kind];
      if (hx > footprint.hx || hy > footprint.hy) throw new Error(`Live container ${id}: the ${site.kind} body (${hx} by ${hy}) is larger than its footprint (${footprint.hx} by ${footprint.hy}).`);
      if (!canOccupy(map, spot.x, spot.y, Math.min(hx, hy))) throw new Error(`Live container ${id} is obstructed at ${spot.x},${spot.y}.`);
      containers.push({ id: id as ContainerId, x: spot.x, y: spot.y, kind: site.kind, schedule, labels, ...(site.turn ? { turn: site.turn } : {}) });
      continue;
    }
    const rolled = rollLoot(catalogue, map, seed, { id, x: spot.x, y: spot.y, schedule, labels });
    if (!rolled) continue;
    const itemKind: ItemKind | undefined = rolled.kind === 'weapon' ? 'weapon'
      : rolled.kind === 'battery' ? 'cell'
      : rolled.kind === 'consumable' ? 'med'
      : rolled.kind === 'ammo' ? 'ammo'
      : rolled.kind === 'tool' ? 'tool'
      : rolled.kind === 'cure' ? rolled.id // a cure's id names its ground kind, so a new cure must add one
      : undefined;
    if (!itemKind) continue;
    context.place(spot.x, spot.y, itemKind, {
      tier: rolled.tier,
      ...(rolled.kind === 'weapon' ? { weaponType: rolled.weaponType, ...(rolled.tier > 1 ? { quality: rolled.tier } : {}) } : {}),
      ...(rolled.kind === 'battery' ? { charge: 0, ...(rolled.id !== 'cell' || hasBatteryVariants ? { capacity: rolled.capacity } : {}) } : {}),
      ...(rolled.kind === 'ammo' ? { family: rolled.family, count: rolled.count } : {}),
      ...(rolled.kind === 'tool' ? { tool: rolled.id, ...(rolled.throwable ? { count: rolled.throwable.spawnCount } : {}) } : {}),
      ...(spot.buildingId ? { buildingId: spot.buildingId } : {}),
      ...(spot.nodeId ? { nodeId: spot.nodeId } : {}),
    }, 0);
  }
  for (const trunk of trunkContainers(map.obstacles)) {
    const { x, y } = trunkSpill(trunk);
    if (!canOccupy(map, x, y, TRUNK_CLEARANCE_RADIUS)) throw new Error(`Live trunk ${trunk.id} has an obstructed spill at ${x},${y}.`);
    containers.push(trunk);
  }
  if (containers.length) {
    checkContainerIds(containers);
    map.containers = containers;
  }
  // The builders sited the starter tools (#1659); place the catalogue's tools on them in catalogue
  // order, after loot so item ids keep their order. Separation 0, as for rolled loot: the builder
  // spaced the tools, and loot may sit nearer a core element site than the default 55 (#1679).
  const tools = catalogue.filter(item => item.kind === 'tool'), toolSites = sites.filter(site => site.kind === 'starter-tool');
  if (toolSites.length && toolSites.length !== tools.length) throw new Error(`Live map needs ${tools.length} starter tool sites; got ${toolSites.length}.`);
  for (const [i, { x, y, nodeId }] of toolSites.entries()) {
    const { id, tier, throwable } = tools[i]!;
    if (!context.place(x, y, 'tool', { tool: id, tier, ...(throwable ? { count: throwable.spawnCount } : {}), nodeId }, 0))
      throw new Error(`Live starter tool ${id} is refused at ${x},${y}.`);
  }
  placeLiveHazards(context, built, origin, content, field);
  return map as GameMap;
}
