// #1628: Bot oscillation diagnostic utility (prerequisite for #1618).
// Runs over bot matches (a seed sweep or a single replay) and reports contestants and hunters
// that move back and forth between two places without progress, with per-tick goal/target and
// planned route traces so target flipping, route flipping, and steering/collision/door cases
// can be distinguished.
//
// Usage:
//   node tools/navigation/bot-oscillation.mjs [--sizes=12x6:4,24x12:2] [--content=content-18] [--max-ticks=3600] [--out=FILE] [--log=FILE]
//   node tools/navigation/bot-oscillation.mjs --replay=FILE [--out=FILE] [--log=FILE]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { generateLiveMap, liveZoneSize } from '../../map/live.ts';
import { contentById, defaultContent } from '../../shared/simulation/content.ts';
import { prebuiltTiles } from '../../shared/simulation/bot-routes.ts';
import { adoptPackedTiles } from '../../shared/free-space.ts';
import { createMatch } from '../../server/match.js';
import { verifyBotCommands } from '../../server/replay-verify.js';
import { readRecording } from '../../shared/recording-format.ts';
import { acquireMachineLock } from '../../tests/helpers/machine-lock.js';

const arg = (name, fallback) => {
  const prefix = `--${name}=`;
  const found = process.argv.find(a => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
};
const numArg = (name, fallback) => Number(arg(name, String(fallback)));

const REPLAY_PATH = arg('replay', null);
const CONTENT_ID = arg('content', defaultContent().id);
const SIZES_SPEC = arg('sizes', '12x6:4,24x12:2');
const MAX_TICKS = numArg('max-ticks', 3600);
const WINDOW = numArg('window', 80);
const MIN_PATH = numArg('min-path', 100);
const MIN_SPAN = numArg('min-span', 35);
const MAX_NET_RATIO = numArg('max-net-ratio', 0.25);
const MIN_REVERSALS = numArg('min-reversals', 3);
const ROLE_FILTER = arg('role', 'all');
const OUT_FILE = arg('out', null);
const LOG_FILE = arg('log', null);
const MAX_STDOUT_CASES = numArg('max-cases', 12);
const SHOW_STATS = process.argv.includes('--stats');

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const fmtPt = p => `${Math.round(p.x)},${Math.round(p.y)}`;

function parseSizes(spec) {
  return spec.split(',').filter(Boolean).map(entry => {
    const [size, countSpec = '1'] = entry.split(':');
    const [seeds, first = '1'] = countSpec.split('@');
    return { size, seeds: Number(seeds), first: Number(first) };
  });
}

function loadReplayArchive(filePath) {
  const raw = readFileSync(filePath);
  const text = filePath.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8');
  if (text.trimStart().startsWith('{') && !text.includes('\n{')) {
    return JSON.parse(text);
  }
  return readRecording(text);
}

/**
 * Detect oscillation in a sliding window of active bot samples.
 * Returns { pathLength, net, span, reversals } if oscillating, else null.
 */
function detectWindowOscillation(samples, stats) {
  if (samples.length < WINDOW) return null;
  if (stats) stats.windowsChecked++;
  let pathLength = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let sumX = 0, sumY = 0;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i].pos;
    if (i > 0) pathLength += dist(samples[i - 1].pos, p);
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    sumX += p.x;
    sumY += p.y;
  }
  if (pathLength < MIN_PATH) return null;
  if (stats) stats.passPath++;
  const span = Math.hypot(maxX - minX, maxY - minY);
  if (span < MIN_SPAN) return null;
  if (stats) stats.passSpan++;
  const net = dist(samples[0].pos, samples[samples.length - 1].pos);
  if (net / pathLength > MAX_NET_RATIO) return null;
  if (stats) stats.passNet++;

  // Principal axis: farthest point A from mean, then farthest point B from A.
  const mean = { x: sumX / samples.length, y: sumY / samples.length };
  let a = samples[0].pos, bestA = -1;
  for (const s of samples) {
    const d = dist(s.pos, mean);
    if (d > bestA) { bestA = d; a = s.pos; }
  }
  let b = a, bestB = -1;
  for (const s of samples) {
    const d = dist(s.pos, a);
    if (d > bestB) { bestB = d; b = s.pos; }
  }
  if (bestB < 1e-6) return null;
  const ux = (b.x - a.x) / bestB;
  const uy = (b.y - a.y) / bestB;

  const hysteresis = Math.max(10, span * 0.25);
  let dir = 0;
  let ext = 0;
  let reversals = 0;
  for (let i = 0; i < samples.length; i++) {
    const proj = (samples[i].pos.x - a.x) * ux + (samples[i].pos.y - a.y) * uy;
    if (i === 0) {
      ext = proj;
      continue;
    }
    if (dir === 0) {
      if (proj >= ext + hysteresis) { dir = 1; ext = proj; }
      else if (proj <= ext - hysteresis) { dir = -1; ext = proj; }
    } else if (dir === 1) {
      if (proj > ext) ext = proj;
      else if (proj < ext - hysteresis) { dir = -1; ext = proj; reversals++; }
    } else {
      if (proj < ext) ext = proj;
      else if (proj > ext + hysteresis) { dir = 1; ext = proj; reversals++; }
    }
  }
  if (stats) {
    stats.maxReversals = Math.max(stats.maxReversals, reversals);
    if (stats.bestCandidates.length < 5) {
      stats.bestCandidates.push({
        tick: samples.at(-1).tick,
        goal: samples.at(-1).trace.goalKind,
        path: Math.round(pathLength),
        span: Math.round(span),
        net: Math.round(net),
        reversals,
      });
    }
  }
  if (reversals < MIN_REVERSALS) return null;
  return { pathLength, net, span, reversals };
}

export function classifyEpisode(records) {
  let targetFlips = 0;
  let targetRevisits = 0;
  let routeReplansSameTarget = 0;
  let routeDirectionFlips = 0;
  let legRevisits = 0;
  let steeringFlips = 0;
  let fleeTicks = 0;
  let blockedRetreatTicks = 0;
  let nearClosedGateTicks = 0;
  const distinctGoals = new Set();
  const targetClusters = [];
  const seenTargetStates = new Set();
  const seenLegsSameTarget = new Set();

  let prevGoalState = null;
  let prevTarget = null;
  let prevRouteGen = null;
  let prevRouteGoal = null;
  let prevLegKey = null;
  let prevSteerAngle = null;
  let prevMoveAngle = null;

  const angleDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const clusterIndex = (clusters, pt) => {
    let idx = clusters.findIndex(c => dist(c, pt) < 30);
    if (idx < 0) {
      idx = clusters.length;
      clusters.push({ x: pt.x, y: pt.y });
    }
    return idx;
  };

  for (const r of records) {
    const t = r.trace;
    if (!t) continue;
    const goalKey = `${t.goalKind}:${t.goalId}`;
    distinctGoals.add(goalKey);
    const tCluster = clusterIndex(targetClusters, t.target);
    const goalState = `${goalKey}@${tCluster}`;
    const targetChanged = prevGoalState !== null && (goalKey !== prevGoalState.split('@')[0] || dist(prevTarget, t.target) > 30);
    if (targetChanged) {
      targetFlips++;
      if (seenTargetStates.has(goalState)) targetRevisits++;
      seenLegsSameTarget.clear();
      prevRouteGoal = null;
      prevLegKey = null;
    }
    seenTargetStates.add(goalState);

    // Measure actual route/leg direction changes from the same position while target is steady.
    const routeGoal = t.route.length > 0 ? t.route[0] : t.leg;
    const legKey = `${Math.round(t.leg.x / 30)},${Math.round(t.leg.y / 30)}`;
    const mvAngle = Math.hypot(t.movement.x, t.movement.y) > 1e-3 ? Math.atan2(t.movement.y, t.movement.x) : null;
    if (t.routeCleared) {
      prevRouteGoal = null;
      prevLegKey = null;
      prevRouteGen = null;
    } else {
      if (!targetChanged && prevRouteGen !== null && !t.flee) {
        const replanned = t.routeGen !== prevRouteGen;
        const legChanged = prevLegKey !== null && legKey !== prevLegKey;
        if (replanned) routeReplansSameTarget++;
        if ((replanned || legChanged) && prevRouteGoal && dist(prevRouteGoal, routeGoal) > 10) {
          const dPrev = dist(t.pos, prevRouteGoal);
          const dCur = dist(t.pos, routeGoal);
          if (dPrev > 1e-3 && dCur > 1e-3) {
            const prevFromCur = Math.atan2(prevRouteGoal.y - t.pos.y, prevRouteGoal.x - t.pos.x);
            const curFromCur = Math.atan2(routeGoal.y - t.pos.y, routeGoal.x - t.pos.x);
            const moveReversed = mvAngle !== null && prevMoveAngle !== null && angleDiff(mvAngle, prevMoveAngle) > Math.PI / 3;
            if (angleDiff(prevFromCur, curFromCur) > Math.PI / 3 && moveReversed) {
              routeDirectionFlips++;
            }
          }
        }
        if (legChanged && seenLegsSameTarget.has(legKey)) legRevisits++;
      }
      seenLegsSameTarget.add(legKey);
      prevRouteGoal = routeGoal;
      prevLegKey = legKey;
    }
    if (mvAngle !== null) prevMoveAngle = mvAngle;

    if (t.flee) fleeTicks++;
    if (t.blockedRetreat) blockedRetreatTicks++;
    if (r.nearClosedGates.length > 0) nearClosedGateTicks++;

    const sdx = t.steered.x - t.pos.x;
    const sdy = t.steered.y - t.pos.y;
    if (Math.hypot(sdx, sdy) > 1e-3) {
      const angle = Math.atan2(sdy, sdx);
      if (prevSteerAngle !== null && !targetChanged && t.routeGen === prevRouteGen) {
        if (angleDiff(angle, prevSteerAngle) > Math.PI * 0.65) {
          steeringFlips++;
        }
      }
      prevSteerAngle = angle;
    }

    prevGoalState = goalState;
    prevTarget = t.target;
    if (!t.routeCleared) {
      prevRouteGen = t.routeGen;
    }
  }

  let primary = 'collision-or-stuck';
  if (targetRevisits >= 1 && targetFlips >= 2) primary = 'target-flipping';
  else if (routeDirectionFlips >= 2 || (legRevisits >= 1 && routeDirectionFlips >= 1)) primary = 'route-flipping';
  else if (fleeTicks > records.length * 0.2 || blockedRetreatTicks > 0 || steeringFlips >= 2) primary = 'steering-or-flee';
  else if (nearClosedGateTicks > records.length * 0.2) primary = 'door-or-gate';

  return {
    primary,
    targetFlips,
    targetRevisits,
    routeReplansSameTarget,
    routeDirectionFlips,
    legRevisits,
    steeringFlips,
    fleeTicks,
    blockedRetreatTicks,
    nearClosedGateTicks,
    distinctGoals: [...distinctGoals],
    targetClusterCount: targetClusters.length,
  };
}

class MatchTracker {
  constructor(label, gatePositions = []) {
    this.label = label;
    this.gatePositions = gatePositions;
    this.bots = new Map();
    this.episodes = [];
    this.samplesRecorded = 0;
    this.stats = { windowsChecked: 0, passPath: 0, passSpan: 0, passNet: 0, maxReversals: 0, bestCandidates: [] };
  }

  recordTick(frame, traces) {
    const traceBySlot = new Map(traces.map(t => [t.slot, t]));
    const gates = frame.gates ?? [];
    for (let slot = 0; slot < frame.players.length; slot++) {
      const p = frame.players[slot];
      if (!p.bot) continue;
      if (ROLE_FILTER !== 'all' && p.role !== ROLE_FILTER) continue;
      let state = this.bots.get(p.id);
      if (!state) {
        state = {
          id: p.id,
          role: p.role,
          window: [],
          activeEpisode: null,
        };
        this.bots.set(p.id, state);
      }

      const trace = traceBySlot.get(slot);
      const pos = trace?.pos;
      const last = state.window.at(-1);
      const teleported = last && pos && dist(last.pos, pos) > 100;
      const active = p.status === 'active' && !p.channel && trace && pos && trace.goalKind !== 'channel' && !teleported;

      if (!active) {
        if (state.activeEpisode) {
          this.closeEpisode(state);
        }
        state.window = [];
        continue;
      }

      const nearClosedGates = [];
      for (let gi = 0; gi < gates.length; gi++) {
        const g = gates[gi];
        const gp = this.gatePositions[gi];
        if (!g.open && gp && dist(pos, gp) < 95) {
          nearClosedGates.push({ id: gp.id ?? gi, x: Math.round(gp.x), y: Math.round(gp.y), locked: Boolean(g.locked) });
        }
      }

      const sample = { tick: frame.tick, pos, trace, nearClosedGates };
      this.samplesRecorded++;
      state.window.push(sample);
      if (state.window.length > WINDOW) state.window.shift();

      const osc = detectWindowOscillation(state.window, this.stats);
      if (osc) {
        if (!state.activeEpisode) {
          state.activeEpisode = {
            id: p.id,
            role: p.role,
            startTick: state.window[0].tick,
            endTick: frame.tick,
            maxReversals: osc.reversals,
            maxSpan: osc.span,
            records: [...state.window],
          };
        } else {
          for (const w of state.window) {
            if (w.tick > state.activeEpisode.endTick && w.tick < sample.tick) {
              state.activeEpisode.records.push(w);
            }
          }
          state.activeEpisode.endTick = frame.tick;
          state.activeEpisode.maxReversals = Math.max(state.activeEpisode.maxReversals, osc.reversals);
          state.activeEpisode.maxSpan = Math.max(state.activeEpisode.maxSpan, osc.span);
          state.activeEpisode.records.push(sample);
        }
      } else if (state.activeEpisode && frame.tick - state.activeEpisode.endTick > Math.floor(WINDOW / 2)) {
        this.closeEpisode(state);
      }
    }
  }

  closeEpisode(state) {
    const ep = state.activeEpisode;
    state.activeEpisode = null;
    if (!ep) return;
    const diagnosis = classifyEpisode(ep.records);
    this.episodes.push({
      match: this.label,
      botId: ep.id,
      role: ep.role,
      startTick: ep.startTick,
      endTick: ep.endTick,
      durationTicks: ep.endTick - ep.startTick + 1,
      maxReversals: ep.maxReversals,
      maxSpan: Math.round(ep.maxSpan * 10) / 10,
      diagnosis,
      records: ep.records,
    });
  }

  finish() {
    for (const state of this.bots.values()) {
      if (state.activeEpisode) this.closeEpisode(state);
    }
    return this.episodes;
  }
}

function formatTraceLine(r) {
  const t = r.trace;
  const goalIdPart = t.goalId >= 0 ? `#${t.goalId}` : '';
  const flags = [
    t.flee ? 'flee' : null,
    t.blockedRetreat ? 'blockedRetreat' : null,
    t.routeCleared ? 'routeCleared' : null,
    t.interacting ? 'E' : null,
  ].filter(Boolean).join(',');
  const routePts = t.route.slice(0, 4).map(fmtPt).join(' -> ');
  const routeTail = t.route.length > 4 ? ` (+${t.route.length - 4})` : '';
  const gates = r.nearClosedGates.length
    ? ` closedGates=[${r.nearClosedGates.map(g => `#${g.id}@${g.x},${g.y}${g.locked ? ':L' : ''}`).join(' ')}]`
    : '';
  return `  t=${String(r.tick).padStart(4)} pos=(${fmtPt(r.pos)}) goal=${t.goalKind}${goalIdPart}@(${fmtPt(t.target)}) leg=(${fmtPt(t.leg)}) rGen=${t.routeGen} status=${t.routeStatus ?? 'none'} wp=(${fmtPt(t.waypoint)}) steer=(${fmtPt(t.steered)}) mv=(${t.movement.x.toFixed(2)},${t.movement.y.toFixed(2)})${flags ? ` flags=[${flags}]` : ''} route=[${routePts}${routeTail}]${gates}`;
}

function formatEpisode(ep, index) {
  const d = ep.diagnosis;
  const header = [
    `=== Case #${index + 1}: ${ep.match} | ${ep.role} ${ep.botId} | ticks ${ep.startTick}..${ep.endTick} (${ep.durationTicks} ticks) ===`,
    `  class=${d.primary} | span=${ep.maxSpan} | reversals=${ep.maxReversals} | targetFlips=${d.targetFlips} | routeReplans=${d.routeReplansSameTarget} | steeringFlips=${d.steeringFlips} | fleeTicks=${d.fleeTicks} | blockedRetreat=${d.blockedRetreatTicks} | nearClosedGate=${d.nearClosedGateTicks}`,
    `  goals=[${d.distinctGoals.join(', ')}] (targetClusters=${d.targetClusterCount})`,
  ];
  const lines = ep.records.map(formatTraceLine);
  return [...header, ...lines].join('\n');
}

async function analyzeReplay(filePath) {
  const archive = loadReplayArchive(filePath);
  const gatePositions = (archive.map?.gates ?? []).map((g, i) => ({ id: g.id ?? i, x: g.x, y: g.y }));
  const tracker = new MatchTracker(`replay:${path.basename(filePath)}`, gatePositions);
  const { ticks } = await verifyBotCommands(archive, {
    maxTicks: MAX_TICKS,
    onTick: match => tracker.recordTick(match.frame(), match.botTraces()),
  });
  return { matches: 1, ticks, episodes: tracker.finish() };
}

async function analyzeSweep(sizesSpec, contentId) {
  const content = contentById(contentId);
  const entries = parseSizes(sizesSpec);
  const allEpisodes = [];
  let matches = 0;
  let totalTicks = 0;

  for (const { size, seeds, first } of entries) {
    const [zoneWidth, zoneHeight] = size.split('x').map(Number);
    const zone = liveZoneSize({ zoneWidth, zoneHeight });
    for (let offset = 0; offset < seeds; offset++) {
      const seed = first + offset;
      const map = generateLiveMap(seed, content, zone);
      for (const tiles of prebuiltTiles(map, content)) adoptPackedTiles(map, tiles);
      const match = await createMatch(seed, zone, map, content);
      const gatePositions = (map.gates ?? []).map((g, i) => ({ id: g.id ?? i, x: g.x, y: g.y }));
      const tracker = new MatchTracker(`${size}:seed-${seed}`, gatePositions);
      matches++;
      try {
        match.start();
        let ticks = 0;
        while (match.frame().phase === 'live' && ticks < MAX_TICKS) {
          match.advance();
          tracker.recordTick(match.frame(), match.botTraces());
          ticks++;
        }
        totalTicks += ticks;
        allEpisodes.push(...tracker.finish());
        if (SHOW_STATS) console.error(`stats ${size} seed ${seed}:`, JSON.stringify(tracker.stats));
        console.error(`swept ${size} seed ${seed} (${ticks} ticks, ${tracker.samplesRecorded} bot-ticks, ${allEpisodes.length} cases so far)`);
      } finally {
        match.dispose();
      }
    }
  }
  return { matches, ticks: totalTicks, episodes: allEpisodes };
}

function summarize(episodes) {
  const byClass = {};
  const byRole = { contestant: 0, gladiator: 0 };
  for (const ep of episodes) {
    byClass[ep.diagnosis.primary] = (byClass[ep.diagnosis.primary] ?? 0) + 1;
    byRole[ep.role] = (byRole[ep.role] ?? 0) + 1;
  }
  return { total: episodes.length, byRole, byClass };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const lock = await acquireMachineLock('bench', { mode: 'shared' });
  try {
    const result = REPLAY_PATH
      ? await analyzeReplay(REPLAY_PATH)
      : await analyzeSweep(SIZES_SPEC, CONTENT_ID);
    const summary = summarize(result.episodes);

    console.log(`Bot oscillation diagnostic: ${result.matches} match(es), ${result.ticks} total ticks`);
    console.log(`Found ${summary.total} oscillation episode(s): contestants=${summary.byRole.contestant}, hunters=${summary.byRole.gladiator}`);
    console.log(`By class: ${JSON.stringify(summary.byClass)}`);

    if (LOG_FILE) {
      mkdirSync(path.dirname(LOG_FILE), { recursive: true });
      const logText = [
        `Bot oscillation diagnostic: ${result.matches} match(es), ${result.ticks} total ticks`,
        `Summary: ${JSON.stringify(summary)}`,
        '',
        ...result.episodes.map((ep, i) => formatEpisode(ep, i)),
      ].join('\n\n') + '\n';
      writeFileSync(LOG_FILE, logText);
      console.log(`Wrote full trace log to ${LOG_FILE}`);
    }

    if (OUT_FILE) {
      mkdirSync(path.dirname(OUT_FILE), { recursive: true });
      writeFileSync(OUT_FILE, JSON.stringify({ ...result, summary }, null, 2) + '\n');
      console.log(`Wrote JSON report to ${OUT_FILE}`);
    }

    const toShow = result.episodes.slice(0, MAX_STDOUT_CASES);
    for (let i = 0; i < toShow.length; i++) {
      console.log('\n' + formatEpisode(toShow[i], i));
    }
    if (result.episodes.length > toShow.length) {
      console.log(`\n... ${result.episodes.length - toShow.length} more episode(s) omitted from stdout (use --log=FILE or --max-cases=N)`);
    }
  } finally {
    lock.release();
  }
}
