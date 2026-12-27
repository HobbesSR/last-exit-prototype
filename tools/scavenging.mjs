// #2211 / #1483. Run from the root. The switches subtract one change at a
// time from the combined preview. Observations are not balance assertions.
// node tools/scavenging.mjs [--base | --regular --standard] [--size 12] [--macro] [--approaches] [--bots] [--save DIR] 1 9 11
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { generate, generateMacro } from '../map/chain.ts';
import { liveChainParams, liveLibrary, liveMapFromBuilt, LIVE_ZONE_SIZES } from '../map/live.ts';
import { mapViews } from '../map/macro/src/chain/map.ts';
import { largestRectangle } from '../map/micro/bays.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { diagnoseBuiltMap } from '../map/micro/diagnose.ts';
import { createAccessMask, createFillMask, createRegionRouteSearch, elementShapes } from '../map/micro/geometry.ts';
import { createLootField } from '../map/micro/loot.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { portalStands } from '../map/micro/portals.ts';
import { sealedShapes } from '../map/micro/sealed.ts';
import { PREVIEW_EXPERIMENTS } from '../map/tools/lab-state.ts';
import { createPortalPlanner, portalGraphOf, regionAt } from '../shared/navigation/portal-graph.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { itemCatalogue } from '../shared/simulation/item-catalogue.ts';
import { rollLoot } from '../shared/simulation/loot-tables.ts';
import { lootReachable, lootRoofMap } from '../tests/helpers/loot-shape.js';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  size: { type: 'string', default: '12' }, save: { type: 'string' },
  base: { type: 'boolean' }, regular: { type: 'boolean' }, standard: { type: 'boolean' }, macro: { type: 'boolean' },
  approaches: { type: 'boolean' }, bots: { type: 'boolean' },
} });
const size = LIVE_ZONE_SIZES.find(s => s.zoneWidth === Number(values.size));
if (!size) throw Error('Choose size 12, 24 or 36.');
const experiments = values.base ? {} : { ...PREVIEW_EXPERIMENTS };
if (values.regular) delete experiments.districtLayout;
if (values.standard) delete experiments.lootProfile;
const content = defaultContent(), catalogue = itemCatalogue(content);
const params = liveChainParams(content, size), library = liveLibrary(params, experiments);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const key = p => p.x + ',' + p.y;

// Coarse screens for enough contiguous land to start a strategy. Only the
// full run tells us what was actually retained after openings and margins.
const plots = { shipyard: [8, 14], block: [20, 20], plant: [10, 10], depot: [10, 10],
  ruins: [6, 7], hut: [4, 4], compound: [10, 10], hall: [6, 6], checkpoint: [5, 6] };

function ground(brief) {
  const fill = createFillMask(brief);
  const xs = brief.cells.map(c => c.x), ys = brief.cells.map(c => c.y);
  const width = Math.max(...xs) - Math.min(...xs) + 1, height = Math.max(...ys) - Math.min(...ys) + 1;
  const plot = plots[brief.type];
  return { type: brief.type, cells: brief.cells.length, fill: fill.cells.length, width, height,
    fits: plot && !!largestRectangle(fill, ...plot),
    irregular: width * height > brief.cells.length, portals: brief.portals.length };
}

// Candidate centres can overlap and are counted before theme restrictions.
// Independently probe final opportunities from the first portal with doors open.
function approaches({ brief, elements, loot, coreElements, sealed }) {
  const closed = sealedShapes({ brief, sealed });
  const field = createLootField(brief, elements, { liveAccess: true, coreElements, avoid: closed });
  const kinds = ['structure-centre', 'alcove', 'hallway-end', 'cover'];
  const capacity = kind => new Set(kinds.flatMap(spot => field.spots(spot, kind)).map(key)).size;
  const from = portalStands(brief).find(s => s.points.length)?.points[0];
  const shapes = [...elements.flatMap(element => elementShapes(element)), ...closed];
  const mask = createAccessMask(brief), radius = microMetrics(brief).clearance.contestant;
  const roofs = loot.some(site => site.kind) && lootRoofMap(elements);
  const route = from && createRegionRouteSearch(mask, shapes, from, radius);
  const missed = loot.filter(site => {
    if (!from) return true;
    if (site.kind) return !lootReachable(mask, shapes, loot, from, site, radius, roofs);
    return !route(site);
  });
  return { looseCandidates: capacity(), starCandidates: capacity('starred-case'), missed: missed.map(s => s.id) };
}

function inventory(region) {
  const { brief, elements, loot, relinquished = [], sealed = [], manifest } = region;
  // A nested handoff can span the very same cells as the first handoff.
  const handed = new Set(relinquished.flatMap(patch => patch.cells.map(key))).size;
  const cases = loot.filter(site => site.kind);
  return { ...ground(brief), handed, sealed: sealed.length, pieces: elements.length, manifest,
    loose: loot.length - cases.length, cases: cases.length,
    stars: cases.filter(site => site.kind === 'starred-case').length,
    ...(values.approaches && (loot.length || brief.type === 'open') ? approaches(region) : {}) };
}

function tally(built, map, seed) {
  const graph = portalGraphOf(map), drops = [];
  const regions = Object.fromEntries(built.regions.map(r => [r.brief.id, inventory(r)]));
  function add(p, kind, tier, source, tool) {
    const id = graph.regions[regionAt(graph, p)].id;
    drops.push({ x: p.x, y: p.y, kind, tier, source, tool, id, type: regions[id].type });
  }
  for (const p of map.items) add(p, p.kind, p.tier, 'loose', p.tool);
  for (const p of map.containers ?? []) {
    const item = rollLoot(catalogue, map, seed, p);
    if (!item) continue;
    const kind = item.kind === 'battery' ? 'cell' : item.id === 'medkit' ? 'med' : item.kind === 'cure' ? item.id : item.kind;
    add(p, kind, item.tier, p.kind, item.kind === 'tool' ? item.id : undefined);
  }
  // Same portal estimate as region-pilots.mjs. This measures the opportunity
  // to divert, not movement time through the rooms on the way there.
  const planner = createPortalPlanner(graph, (a, targets) => targets.map(b => distance(a, b)), 'straight');
  const away = drops.filter(d => d.type !== 'arrival');
  function nearest(start, targets) {
    let best = Infinity, region;
    for (const target of targets.toSorted((a, b) => distance(start, a) - distance(start, b))) {
      if (distance(start, target) >= best) break;
      const route = planner.route(start, target);
      if (route.length < best) {
        best = route.length;
        region = target.id;
      }
    }
    return { region, cells: Number.isFinite(best) ? Math.round(best / graph.cellSize) : null };
  }
  const weapons = away.filter(d => d.kind === 'weapon');
  const searches = map.spawns.map(start => {
    const first = nearest(start, weapons);
    const alternate = nearest(start, weapons.filter(w => w.id !== first.region));
    return { first, alternate };
  });
  const closest = { weapon: searches[0].first.cells };
  for (const kind of ['cell', 'tool']) closest[kind] = nearest(map.entry, away.filter(d => d.kind === kind)).cells;
  const pile = Math.max(0, ...weapons.map(p => weapons.filter(q => distance(p, q) < 9 * graph.cellSize).length));
  const ids = [map.obstacles, map.gates, map.items].map(list => list.at(-1)?.id);
  return { regions, closest, searches, pile, drops, ids, entry: map.entry, trunks: map.containers?.filter(c => c.kind === 'trunk').length ?? 0,
    defects: diagnoseBuiltMap(built), width: map.width, height: map.height };
}

async function play(seed, map) {
  const { createGame, disposePhysics, snapshot } = await import('../shared/simulation.ts');
  const { startGame, stepGame } = await import('../shared/simulation/tick.ts');
  const game = await createGame(seed, map, content, undefined, size), equipped = {};
  try {
    startGame(game);
    while (game.phase === 'live') {
      stepGame(game);
      const frame = snapshot(game);
      for (const player of frame.players) {
        if (player.role !== 'contestant') continue;
        const times = equipped[player.id] ??= {};
        for (const item of player.inventory ?? []) if (item) times[item.kind] ??= frame.tick;
        times.status = player.status;
      }
    }
    return { ticks: game.tick, equipped };
  } finally {
    disposePhysics(game);
  }
}

if (values.save) mkdirSync(values.save, { recursive: true });
for (const seed of (positionals.length ? positionals.map(Number) : [1])) {
  if (!Number.isSafeInteger(seed)) throw new Error('Choose integer match seeds.');
  const chain = (values.macro ? generateMacro : generate)(seed, params, library);
  const landing = chain.layout.setPieces.find(piece => piece.setPieceClass === 'start')?.setPiece;
  const result = { seed, size, experiments, landing };
  if (values.macro) {
    result.regions = Object.fromEntries(mapViews(chain).briefs.map(b => [b.id, ground(b)]));
  } else {
    const built = composeRegions(chain.results), map = liveMapFromBuilt(seed, built);
    Object.assign(result, tally(built, map, seed));
    if (values.bots) result.bots = await play(seed, map);
  }
  if (values.save) writeFileSync(values.save + '/' + seed + '.json', JSON.stringify(result));
  const rows = Object.values(result.regions);
  const counts = {};
  for (const drop of result.drops ?? []) counts[drop.kind] = (counts[drop.kind] ?? 0) + 1;
  console.log(JSON.stringify({ seed, ...counts, nearest: result.closest, pile: result.pile, defects: result.defects?.length,
    missed: rows.flatMap(r => r.missed ?? []), regions: rows.length, irregular: rows.filter(r => r.irregular).length,
    tight: rows.filter(r => r.fits === false).length,
    ticks: result.bots?.ticks }));
}
