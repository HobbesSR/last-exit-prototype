// Compare how gladiator bots hunt under two or more contents (#681): whole bot-only live-chain matches, seed by seed.
// node tools/navigation/hunter-report.mjs [output.json]   CONTENTS=content-6,content-7  SIZES=12x6:4,24x12:2,36x18:2  MAX_TICKS=
// For iterating, one map and part of a match take about a minute: SIZES=12x6:1@3 MAX_TICKS=1500 (seed 3 only, first 1,500 ticks).
// Per match: outcome (escaped, eliminated, kills by gladiators), how far gladiators travelled, how long they spent
// still (under STILL_RANGE in STILL_TICKS) while the match was live, the share of ticks a gladiator saw a contestant
// and the share it held a heard-gunfire cue (#684), how far each contestant shot was from the nearest gladiator (the
// distances hearing ranges are set against), how many cues a gladiator later came within REACHED of (and, of those heard from beyond FAR, how many it reached within WITHIN, and how many led it to see a contestant within CONTACT of the cue in that time, and how soon), how fast contestants
// close on the newest cue they hear (opportunists and the rest apart, #685), how many transits gladiators took (#683), and route-search work (expansions, repaths, portal plans) and the bot phase's cost. Runs sequentially under the bench lock.
import { writeFileSync } from 'node:fs';
import { generateLiveMap, liveZoneSize } from '../../map/live.ts';
import { contentById } from '../../shared/simulation/content.ts';
import { isOpportunistic } from '../../shared/simulation/bots.ts';
import { prebuiltTiles } from '../../shared/simulation/bot-routes.ts';
import { visibleTo } from '../../shared/simulation/visibility.ts';
import { matchOf, stateOf } from '../../shared/simulation/tick.ts';
import { setDoor } from '../../shared/simulation/doors.ts';
import { adoptPackedTiles } from '../../shared/free-space.ts';
import { createMatch } from '../../server/match.js';
import * as profiler from '../../shared/profiler.ts';
import { acquireMachineLock } from '../../tests/helpers/machine-lock.js';

const CONTENTS = (process.env.CONTENTS ?? 'content-6,content-7').split(',');
// `size:n` plays seeds 1..n; `size:n@first` plays n seeds from `first`.
const SIZES = (process.env.SIZES ?? '12x6:4,24x12:2,36x18:2').split(',').map(entry => {
  const [size, spec] = entry.split(':'), [seeds, first = '1'] = spec.split('@');
  return { size, seeds: Number(seeds), first: Number(first) };
});
const MAX_TICKS = Number(process.env.MAX_TICKS) || Infinity;
const STILL_TICKS = 100, STILL_RANGE = 40, REACHED = 400, FAR = 1500, WITHIN = (Number(process.env.WITHIN_S) || 120) * 20, CONTACT = 800;
const WORK = ['work.route.expansions', 'work.repath', 'work.route.portalPlans', 'sim.bots', 'sim.bots.plan'];

async function playMatch(size, seed, contentId) {
  const [zoneWidth, zoneHeight] = size.split('x').map(Number), zone = liveZoneSize({ zoneWidth, zoneHeight }), content = contentById(contentId);
  const map = generateLiveMap(seed, content, zone);
  for (const tiles of prebuiltTiles(map, content)) adoptPackedTiles(map, tiles);
  const match = await createMatch(seed, zone, map, content), s = match.diagnosticState;
  match.start();
  // This tool's own copy of the players: refreshed from the match after each tick, since the game keeps only its roster.
  const core = matchOf(s), players = s.players.map(p => ({ ...p }));
  let now;
  const refresh = () => {
    now = stateOf(s);
    now.players.forEach((p, slot) => Object.assign(players[slot], p));
    // Doors block sight, which `visibleTo` reads from the game.
    for (const { gateIdx, open, locked } of now.gates) setDoor(s, gateIdx, { open, locked });
  };
  const heardBy = p => core.heard(p.id).filter(cue => cue.until > s.tick).map(({ at: [x, y], tick }) => ({ x, y, tick }));
  refresh();
  const gladiators = players.filter(p => p.role === 'gladiator'), anchor = new Map(gladiators.map(p => [p, { x: p.x, y: p.y, tick: 0 }]));
  let travelled = 0, still = 0, seeing = 0, hearing = 0, active = 0, ticks = 0, lastShot = -1, reached = 0, transits = 0;
  const shotDistances = [], arrivals = [], contacts = [], heardCues = new Map(gladiators.map(p => [p, new Map()]));
  const contestants = players.filter(p => p.role === 'contestant'), closing = { opportunist: [0, 0], cautious: [0, 0] };
  const sums = Object.fromEntries(WORK.map(name => [name, 0]));
  profiler.reset(); profiler.enable(true);
  while (s.phase === 'live' && ticks < MAX_TICKS) {
    const before = new Map(gladiators.map(p => [p, { x: p.x, y: p.y }]));
    const listening = contestants.filter(p => p.status === 'active').map(p => ({ p, cue: heardBy(p).at(-1), x: p.x, y: p.y })).filter(entry => entry.cue);
    match.advance(); ticks++; refresh();
    const frame = profiler.frame() ?? {};
    for (const name of WORK) sums[name] += frame[name] ?? 0;
    for (const { p, cue, x, y } of listening) {
      if (p.status !== 'active') continue;
      const sum = closing[isOpportunistic(p) ? 'opportunist' : 'cautious'];
      sum[0] += Math.hypot(x - cue.x, y - cue.y) - Math.hypot(p.x - cue.x, p.y - cue.y); sum[1]++;
    }
    // A shot is a contestant's new projectiles in one tick, however many pellets; measured from where the shooter stands.
    const shooters = new Set(now.projectiles.filter(q => q.id > lastShot && !q.trap).map(q => q.owner));
    lastShot = Math.max(lastShot, ...now.projectiles.map(q => q.id));
    for (const id of shooters) {
      const shooter = players.find(p => p.id === id);
      if (shooter?.role !== 'contestant') continue;
      const near = gladiators.filter(p => p.status === 'active').map(p => Math.hypot(p.x - shooter.x, p.y - shooter.y));
      if (near.length) shotDistances.push(Math.min(...near));
    }
    for (const p of gladiators) {
      if (p.status !== 'active') { anchor.set(p, { x: p.x, y: p.y, tick: s.tick }); continue; }
      active++;
      // A landing starts the full rail cooldown, and nothing else does.
      if (p.railCd === 180) transits++;
      const was = before.get(p);
      travelled += Math.hypot(p.x - was.x, p.y - was.y);
      const seen = players.filter(t => t.role === 'contestant' && t.status === 'active' && visibleTo(s, p, t));
      if (seen.length) seeing++;
      const cues = heardBy(p), held = heardCues.get(p);
      if (cues.length) hearing++;
      for (const cue of cues) if (!held.has(`${cue.x},${cue.y},${cue.tick}`)) held.set(`${cue.x},${cue.y},${cue.tick}`, { ...cue, reached: false, arrived: false, contact: false, far: Math.hypot(p.x - cue.x, p.y - cue.y) > FAR });
      for (const cue of held.values()) if (!cue.reached && Math.hypot(p.x - cue.x, p.y - cue.y) < REACHED) { cue.reached = true; reached++; }
      // A shot heard from afar, followed: the gladiator later comes within REACHED of where it was heard, or sees a
      // contestant standing within CONTACT of it, within WITHIN of hearing it. Contact anywhere else does not count.
      for (const cue of held.values()) {
        const since = s.tick - cue.tick;
        if (!cue.far || since <= 0 || since > WITHIN) continue;
        if (!cue.arrived && Math.hypot(p.x - cue.x, p.y - cue.y) < REACHED) { cue.arrived = true; arrivals.push(since); }
        if (!cue.contact && seen.some(t => Math.hypot(t.x - cue.x, t.y - cue.y) < CONTACT)) { cue.contact = true; contacts.push(since); }
      }
      const a = anchor.get(p);
      if (Math.hypot(p.x - a.x, p.y - a.y) >= STILL_RANGE) anchor.set(p, { x: p.x, y: p.y, tick: s.tick });
      else if (s.tick - a.tick >= STILL_TICKS) still++;
    }
  }
  profiler.enable(false);
  match.dispose();
  return {
    size, seed, content: contentId, ticks,
    escaped: contestants.filter(p => p.status === 'escaped').length,
    eliminated: contestants.filter(p => p.status === 'eliminated').length,
    gladiatorKills: gladiators.reduce((sum, p) => sum + (p.kills ?? 0), 0), transits,
    travelledPerTick: travelled / Math.max(1, active), stillShare: still / Math.max(1, active), seeingShare: seeing / Math.max(1, active),
    hearingShare: hearing / Math.max(1, active), shots: shotDistances.length, shotDistance: quantiles(shotDistances),
    cuesHeard: [...heardCues.values()].reduce((sum, held) => sum + held.size, 0), cuesReached: reached, farCues: [...heardCues.values()].reduce((sum, held) => sum + [...held.values()].filter(cue => cue.far).length, 0), farArrived: arrivals.length, arrivalTicks: quantiles(arrivals), farContact: contacts.length, contactTicks: quantiles(contacts),
    closingPerTick: Object.fromEntries(Object.entries(closing).map(([kind, [sum, n]]) => [kind, n ? sum / n : null])), listeningTicks: closing.opportunist[1] + closing.cautious[1],
    perTick: Object.fromEntries(WORK.map(name => [name, sums[name] / Math.max(1, ticks)])),
  };
}

function quantiles(values) {
  const sorted = [...values].sort((a, b) => a - b), at = q => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]) : null;
  return { p25: at(0.25), p50: at(0.5), p75: at(0.75) };
}

// The lock keeps the cost columns comparable. A capped run is for behaviour, so it skips the lock; its costs are not comparable.
if (MAX_TICKS === Infinity) await acquireMachineLock('bench');
else console.log(`Capped at ${MAX_TICKS} ticks, without the bench lock: behaviour only, costs not comparable.`);
const results = [];
for (const { size, seeds, first } of SIZES) for (let seed = first; seed < first + seeds; seed++) for (const content of CONTENTS) {
  const row = await playMatch(size, seed, content);
  results.push(row);
  console.log(`${size} seed ${seed} ${content}: ${row.ticks} ticks, escaped ${row.escaped}, eliminated ${row.eliminated}, gladiator kills ${row.gladiatorKills}, transits ${row.transits},`
    + ` travel ${row.travelledPerTick.toFixed(2)}/tick, still ${(100 * row.stillShare).toFixed(1)}%, seeing ${(100 * row.seeingShare).toFixed(1)}%,`
    + ` hearing ${(100 * row.hearingShare).toFixed(1)}%, shots ${row.shots} (nearest gladiator p25/50/75 ${row.shotDistance.p25}/${row.shotDistance.p50}/${row.shotDistance.p75}),`
    + ` cues ${row.cuesHeard} reached ${row.cuesReached}, heard from beyond ${FAR} ${row.farCues}, within ${WITHIN / 20} s reached ${row.farArrived} (ticks p50 ${row.arrivalTicks.p50}) and contact there ${row.farContact} (ticks p50 ${row.contactTicks.p50}), closing opp/caut ${row.closingPerTick.opportunist?.toFixed(2)}/${row.closingPerTick.cautious?.toFixed(2)} per tick,`
    + ` expansions ${row.perTick['work.route.expansions'].toFixed(0)}/tick, sim.bots ${row.perTick['sim.bots'].toFixed(2)} ms`);
}
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ contents: CONTENTS, node: process.version, results }, null, 1));
