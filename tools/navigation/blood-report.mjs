// How gladiator bots spend their time on blood: whole bot-only live-chain matches, faster than real time, judged from
// their traces and the frames rather than from the core's own bookkeeping. Behaviour only, so it takes no bench lock.
//   node tools/navigation/blood-report.mjs [--sizes=24x12:4] [--content=ID] [--max-ticks=N] [--episodes] [--out=FILE]
// `--episodes` prints each episode: its leads, their age and distance, and what ended it.
// `size:n@first` plays n seeds from `first`.
//
// - lead: one stretch of heading for one decal. Its age, distance and travel are taken when it starts and ends.
// - known: the lead's decal was thrown by a contestant the gladiator was chasing in sight, so it already knew the source.
// - far / stale: the decal was beyond sight range (620) when taken up / had been down for over 10 s.
// - turnback: consecutive leads or search waypoints within one episode, over 120 degrees apart.
// - episode: an unbroken stretch of blood goals. It pays off when the gladiator sees a contestant within 5 s of its end.
import { writeFileSync } from 'node:fs';
import { generateLiveMap, liveZoneSize } from '../../map/live.ts';
import { contentById, defaultContent } from '../../shared/simulation/content.ts';
import { prebuiltTiles } from '../../shared/simulation/bot-routes.ts';
import { adoptPackedTiles } from '../../shared/free-space.ts';
import { createMatch } from '../../server/match.js';

const arg = (name, fallback) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const content = contentById(arg('content', defaultContent().id)), MAX_TICKS = Number(arg('max-ticks', Infinity));
const EPISODES = process.argv.includes('--episodes');
const SIGHT = 620, STALE = 200, PAYOFF = 100;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

async function play(size, seed) {
  const [zoneWidth, zoneHeight] = size.split('x').map(Number), zone = liveZoneSize({ zoneWidth, zoneHeight });
  const map = generateLiveMap(seed, content, zone);
  for (const tiles of prebuiltTiles(map, content)) adoptPackedTiles(map, tiles);
  const match = await createMatch(seed, zone, map, content);
  const sum = { active: 0, chaseTicks: 0, trailTicks: 0, searchTicks: 0, knownTicks: 0, leads: 0, known: 0, far: 0, stale: 0,
    travel: 0, turnbacks: 0, episodes: 0, paidOff: 0, episodeTicks: 0, longest: 0 };
  const bots = new Map();
  const endLead = b => { b.lead = null; };
  match.start();
  let ticks = 0, frame = match.frame();
  while (frame.phase === 'live' && ticks < MAX_TICKS) {
    match.advance(); ticks++; frame = match.frame();
    const blood = frame.blood ?? [];
    const traces = match.botTraces();
    for (const trace of traces) {
      const p = frame.players[trace.slot];
      if (p?.role !== 'gladiator') continue;
      if (!bots.has(trace.slot)) bots.set(trace.slot, { knownBlood: new Set(), lead: null, heading: null, at: null, episode: null, ended: [] });
      const b = bots.get(trace.slot), kind = trace.goalKind, here = trace.pos;
      sum.active++;
      if (kind === 'nearest') {
        sum.chaseTicks++;
        // The trace's target is the chased contestant's position while it is in sight.
        for (const d of blood) if (frame.tick - d.thrown <= 1 && dist({ x: d.fromX, y: d.fromY }, trace.target) < 40) b.knownBlood.add(d.id);
        for (const at of b.ended) if (frame.tick - at <= PAYOFF) sum.paidOff++;
        b.ended = [];
      }
      const onBlood = kind === 'trail' || kind === 'search';
      if (onBlood && b.at) sum.travel += Math.min(50, dist(here, b.at));
      if (kind === 'trail') sum.trailTicks++;
      if (kind === 'search') sum.searchTicks++;
      if (onBlood) {
        if (b.episode === null) { b.episode = frame.tick; b.log = []; }
        const key = `${kind}:${Math.round(trace.target.x)},${Math.round(trace.target.y)}`;
        if (b.lead?.key !== key) {
          const angle = Math.atan2(trace.target.y - here.y, trace.target.x - here.x);
          if (b.heading !== null && Math.cos(angle - b.heading) < -0.5) sum.turnbacks++;
          b.heading = angle;
          b.lead = { key, known: false };
          const step = { tick: frame.tick, kind, away: Math.round(dist(here, trace.target)), degrees: Math.round(angle * 180 / Math.PI) };
          b.log.push(step);
          if (kind === 'trail') {
            const drop = blood.filter(d => d.landed <= frame.tick).sort((x, y) => dist(x, trace.target) - dist(y, trace.target))[0];
            sum.leads++;
            if (drop) step.age = frame.tick - drop.landed;
            if (drop && b.knownBlood.has(drop.id)) { sum.known++; b.lead.known = true; }
            if (dist(here, trace.target) > SIGHT) sum.far++;
            if (drop && frame.tick - drop.landed > STALE) sum.stale++;
          }
        }
        if (b.lead.known) sum.knownTicks++;
      } else {
        endLead(b);
        b.heading = null;
        if (b.episode !== null) {
          const length = frame.tick - b.episode;
          sum.episodes++; sum.episodeTicks += length; sum.longest = Math.max(sum.longest, length);
          if (EPISODES) {
            const near = Math.min(...traces.filter(t => frame.players[t.slot]?.role === 'contestant').map(t => dist(t.pos, here)));
            console.log(`  slot ${trace.slot} ticks ${b.episode}..${frame.tick} then ${kind}, nearest contestant ${Math.round(near)}: ${b.log.map(e => `${e.kind}@${e.tick}${e.age === undefined ? '' : ` age ${e.age}`} ${e.away}u ${e.degrees}deg`).join('; ')}`);
          }
          if (kind === 'nearest') sum.paidOff++; else b.ended.push(frame.tick);
          b.episode = null;
        }
      }
      b.at = here;
    }
  }
  const contestants = frame.players.filter(p => p.role === 'contestant');
  match.dispose();
  return { size, seed, ticks, ...sum, eliminated: contestants.filter(p => p.status === 'eliminated').length,
    escaped: contestants.filter(p => p.status === 'escaped').length,
    gladiatorKills: frame.players.filter(p => p.role === 'gladiator').reduce((n, p) => n + (p.kills ?? 0), 0) };
}

const rows = [], pct = (a, b) => `${(100 * a / Math.max(1, b)).toFixed(1)}%`;
const line = r => `trail ${pct(r.trailTicks, r.active)}, search ${pct(r.searchTicks, r.active)}, chase ${pct(r.chaseTicks, r.active)} of ${r.active} bot-ticks;`
  + ` leads ${r.leads} (known ${r.known}, far ${r.far}, stale ${r.stale}), ticks on known blood ${r.knownTicks}, turnbacks ${r.turnbacks}, travel ${Math.round(r.travel)};`
  + ` episodes ${r.episodes} mean ${(r.episodeTicks / Math.max(1, r.episodes)).toFixed(0)} longest ${r.longest} ticks, paid off ${pct(r.paidOff, r.episodes)};`
  + ` gladiator kills ${r.gladiatorKills}, eliminated ${r.eliminated}, escaped ${r.escaped}`;
for (const entry of arg('sizes', '24x12:4').split(',')) {
  const [size, spec = '1'] = entry.split(':'), [n, first = '1'] = spec.split('@');
  for (let seed = Number(first); seed < Number(first) + Number(n); seed++) {
    const row = await play(size, seed);
    rows.push(row);
    console.log(`${size} seed ${seed}, ${row.ticks} ticks: ${line(row)}`);
  }
}
const total = {};
for (const row of rows) for (const [key, value] of Object.entries(row)) if (typeof value === 'number') total[key] = key === 'longest' ? Math.max(total[key] ?? 0, value) : (total[key] ?? 0) + value;
console.log(`TOTAL ${rows.length} matches: ${line(total)}`);
if (arg('out', null)) writeFileSync(arg('out', null), JSON.stringify({ content: content.id, rows, total }, null, 1));
