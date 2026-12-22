// The opening placement's continuity across #1428 stage 1 (review 1205): the tick-0 actor poses of scenarios where the
// opening placement must move actors, from the repository at `--root` (default: this one). Run it on a checkout before
// #1428 stage 1, where `createGame`'s old setup world placed them, and on one after, where the match does; then compare.
//   node tools/opening-placement-continuity.mjs --root=<checkout> > poses.json
// Each checkout needs its own built core (`node tools/build-core.mjs` there). Uses only APIs both sides have.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const arg = process.argv.find(a => a.startsWith('--root='));
const root = path.resolve(arg ? arg.slice('--root='.length) : path.join(import.meta.dirname, '..'));
const load = file => import(pathToFileURL(path.join(root, file)).href);
const { createGame, disposePhysics, joinGame } = await load('shared/simulation.ts');
const { startGame } = await load('shared/simulation/tick.ts');
const { contentById } = await load('shared/simulation/content.ts');
const { generateLiveMap, DEFAULT_LIVE_ZONE_SIZE } = await load('map/live.ts');
// A checkout from before the numeric kinds (#2137) names them.
const ACTOR = (await load('shared/enum-tables.ts')).EntityId?.actor ?? 'actor';
const { arena } = await load('tests/helpers/arena.js');

/** Twelve contestants (so `c10` sorts before `c2`) and two gladiators. */
function content() {
  const c = structuredClone(contentById('content-7'));
  c.roster = { contestants: Array.from({ length: 12 }, (_, i) => `C${i}`), gladiators: [{ name: 'G0', kit: 'striker' }, { name: 'G1', kit: 'warden' }] };
  return c;
}

/** A small arena where every spawn contends for one spot beside a crate and a wall. */
function crowded() {
  const spot = { x: 300, y: 300 };
  return arena({ cols: 6, rows: 4, seed: 5, obstacles: [{ id: 'wall', x: 330, y: 200, w: 20, h: 200 }],
    physicsProps: [{ id: 'crate', profile: 'crate', x: 260, y: 330 }],
    spawns: Array.from({ length: 12 }, (_, i) => ({ x: spot.x + (i % 3) * 3, y: spot.y + (i % 2) * 2 })),
    hunterSpawns: [{ x: 305, y: 300 }, { x: 300, y: 305 }] }).map;
}

/** A generated live map with every contestant's and hunter's spawn moved onto the first contestant spawn. */
function collapsed(seed) {
  const map = generateLiveMap(seed, content(), DEFAULT_LIVE_ZONE_SIZE);
  const spot = map.spawns[0];
  map.spawns = Array.from({ length: 12 }, () => ({ ...spot }));
  map.hunterSpawns = [{ ...spot }, { ...spot }];
  return map;
}

/** Joins that relabel the places so their labels sort in the opposite order. */
function relabel(s) {
  for (let i = 0; i < 12; i++) joinGame(s, `p${String(99 - i).padStart(2, '0')}`, 'contestant');
}

async function poses(map, seat = () => {}) {
  const s = await createGame(17, map, content());
  try {
    seat(s);
    const { match } = startGame(s);
    const ids = match.ids, snapshot = match.snapshot();
    // By roster place, so both sides name the same actor whatever its label.
    return s.players.map((p, slot) => {
      const word = ids.actorAtSlot[slot];
      // A checkout from before #1493 holds a pose as `{ body, at }`.
      const pose = snapshot.poses.find(e => { const id = e.id ?? e.body; return id.kind === ACTOR && id.id === word; });
      return [slot, pose ? (pose.value ?? pose).at : null];
    });
  } finally { disposePhysics(s); }
}

const scenarios = {
  crowded: () => poses(crowded()),
  'crowded, relabelled before the start': () => poses(crowded(), relabel),
  'seed 4217, collapsed spawns': () => poses(collapsed(4217)),
  'seed 4217, collapsed spawns, relabelled': () => poses(collapsed(4217), relabel),
};
const out = {};
for (const [name, run] of Object.entries(scenarios)) {
  try { out[name] = await run(); } catch (error) { out[name] = { error: String(error.message) }; }
}
console.log(JSON.stringify(out, null, 1));
