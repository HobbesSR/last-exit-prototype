// How the local player's motion looks over a bad link (#2178): a real match, the production input clock, predictor and
// eased eye, and scheduled delivery with delay, jitter and loss. No sockets or browser. Scores, per scenario:
//   miss    where prediction put the player for a tick, against where the server then put them (units)
//   off     the drawn eye against the server's path at the moment being predicted (units; easing lag included)
//   jump    a drawn step longer than the player could have moved: how many over 2 units, and the longest
//   back    drawn movement against the way the server moved the player: total units
// Usage: node tools/physics/prediction-feel.mjs [--profiles=typical,wifi] [--scenarios=run,push] [--json]
import { createGame, disposePhysics, playerView, setInput, stateOf, step } from '../../shared/simulation.ts';
import { startGame } from '../../shared/simulation/tick.ts';
import { defaultContent } from '../../shared/simulation/content.ts';
import { seatMetadata } from '../../shared/simulation/relations.ts';
import { predictionConstants } from '../../shared/simulation/physics-presentation.ts';
import { createFrameNormalizer } from '../../shared/relational-frame.ts';
import { createInputClock } from '../../shared/input-clock.ts';
import { sweptClear } from '../../shared/movement.ts';
import { createPhysicsPrediction } from '../../public/physics-prediction.js';
import { EYE_SLACK, easeEye } from '../../public/eye.js';
import { arena } from '../../tests/helpers/arena.js';
import { identifyItems } from '../../tests/helpers/item-identity.js';
import { chooseProfiles } from '../../tests/helpers/network-profiles.js';

const TICK = 50, FRAME = 1000 / 60, TICKS = 240, REPEATS = 3;
const option = name => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
const wave = tick => ({ x: [1, 0, -1, 0][Math.floor(tick / 12) % 4], y: [0, 1, 0, -1][Math.floor(tick / 12) % 4] });
const right = () => ({ x: 1, y: 0 });
const shuttle = tick => ({ x: Math.floor(tick / 40) % 2 ? -1 : 1, y: 0 });
const tool = kind => player => { player.inventory[4] = { kind: 'tool', tool: kind, instanceId: 't', lineageId: 't' }; };

const SCENARIOS = {
  // Turning every 0.6 s in the open: only the link can make prediction wrong.
  run: { move: wave },
  // Sliding along a wall.
  wall: { obstacles: [{ id: 'w', kind: 'ruin-wall', x: 700, y: 60, w: 20, h: 1000 }], move: tick => ({ x: 1, y: Math.floor(tick / 40) % 2 ? -0.6 : 0.6 }) },
  // Walking crates and cases along.
  push: { props: true, move: shuttle },
  // Walking into someone who stands still.
  body: { other: { x: 700, y: 500 }, move: shuttle },
  // Someone chasing and pushing the player, who mostly stands still.
  shoved: { other: { x: 700, y: 500 }, otherMove: (them, me) => { const d = Math.hypot(me.x - them.x, me.y - them.y); return { x: (me.x - them.x) / d, y: (me.y - them.y) / d }; }, move: tick => ({ x: 0, y: tick % 40 < 10 ? (tick % 80 < 40 ? 1 : -1) : 0 }) },
  // The Dash tool, twice.
  dash: { arrange: tool('dash'), move: tick => ({ x: 0, y: Math.floor(tick / 40) % 2 ? -1 : 1 }), skill: tick => tick % 125 === 30, aim: tick => tick < 125 ? 0 : Math.PI },
  // Pulled along by a grappling hook.
  grapple: { obstacles: [{ id: 'w', kind: 'ruin-wall', x: 780, y: 300, w: 40, h: 400 }], arrange: tool('grappling-hook'), move: tick => ({ x: tick < 130 ? 0 : -1, y: 0 }), skill: tick => tick % 115 === 30, aim: () => 0 },
};

function random(seed) { let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; }

async function play(scenario, profile, seed) {
  const { map } = arena({ cols: 12, rows: 6, spawns: [{ x: 500, y: 500 }, scenario.other ?? { x: 1500, y: 900 }], obstacles: scenario.obstacles ?? [] });
  if (scenario.props) {
    map.physicsProps = [{ id: 'crate', profile: 'crate', x: 620, y: 500 }];
    map.containers = [{ id: 'case', x: 420, y: 500, kind: 'gun-case', schedule: 'general', labels: ['weapon'] }];
  }
  const content = { ...defaultContent(), roster: { contestants: ['Self', 'Other'], gladiators: [] } };
  const game = await createGame(4217, map, content);
  for (const p of game.players) p.bot = false;
  scenario.arrange?.(game.players[0]); identifyItems(game);
  startGame(game);
  const frames = createFrameNormalizer();
  frames.envelope({ roster: seatMetadata(game), map: game.map, constants: predictionConstants(game.version, game.content.actorPhysics) });

  const roll = random(seed), clock = createInputClock();
  let now = 0, lossy = false;
  const lost = () => {
    if (!profile.burst) return roll() < profile.loss;
    const out = 1 / profile.burst, into = profile.loss * out / (1 - profile.loss);
    return lossy = roll() < (lossy ? 1 - out : into);
  };
  const flight = () => profile.rtt / 2 - Math.log(1 - roll()) * profile.jitter;
  const queue = []; let order = 0;
  const at = (time, run) => queue.push({ time, order: order++, run });
  const predictor = await createPhysicsPrediction(game.map, 'c0');
  const truth = [], shown = [], eyes = [], corrected = [], cpu = [];
  let shift = null, newest = -1, seq = 0, sent = [], eye = null, previous = null;
  const pose = () => { const { x, y } = stateOf(game).players[0]; return { x, y }; };
  const timed = run => { const begin = performance.now(); run(); cpu.push(performance.now() - begin); };
  truth[game.tick] = pose();

  const serve = () => {
    if (scenario.otherMove) setInput(game, 'c1', { seq: game.tick, ...scenario.otherMove(stateOf(game).players[1], stateOf(game).players[0]) });
    step(game); truth[game.tick] = pose();
    if (!lost()) {
      const frame = frames.normalize(playerView(game, 'c0'));
      at(now + flight(), () => {
        if (frame.tick <= newest) return;
        newest = frame.tick;
        clock.observe(frame.tick, now, frame.players.find(p => p.id === 'c0').inputMargin);
        timed(() => predictor.correct(frame));
      });
    }
    if (game.tick < TICKS) at(now + TICK, serve);
  };
  const send = () => {
    const tick = clock.stamp(now, profile.rtt);
    if (tick !== null) {
      const input = { seq: seq++, tick, ...scenario.move(tick), sneak: false, ...(scenario.skill?.(tick) ? { skill: true } : {}), ...(scenario.aim ? { aim: scenario.aim(tick) } : { aim: 0 }) };
      shift = now - tick * TICK;
      timed(() => predictor.input(input));
      const { x, y } = predictor.value();
      shown.push({ tick, x, y });
      // As on datagrams: each carries the two inputs before it.
      sent = [...sent, input].slice(-3);
      const carried = sent;
      if (!lost()) at(now + flight(), () => { for (const i of carried) setInput(game, 'c0', { ...i }); });
    }
    at(now + (tick === null ? TICK : clock.delay(now)), send);
  };
  const draw = () => {
    const value = predictor.value();
    if (value) {
      eye = easeEye(eye, value, { cut: false, local: true, delta: FRAME, rawDelta: FRAME,
        clear: (a, b) => sweptClear(game.map, a, b, 11.2875 - EYE_SLACK), correction: predictor.takeCorrection() });
      if (previous && shift !== null) eyes.push({ tick: (now - shift) / TICK, x: eye.x, y: eye.y, dx: eye.x - previous.x, dy: eye.y - previous.y });
      previous = { x: eye.x, y: eye.y };
    }
    at(now + FRAME, draw);
  };
  at(TICK, serve); at(TICK * 1.3, send); at(FRAME, draw);
  try {
    while (game.tick < TICKS) {
      queue.sort((a, b) => a.time - b.time || a.order - b.order);
      const event = queue.shift(); now = event.time; event.run();
    }
  } finally { predictor.dispose(); disposePhysics(game); }

  // The first second is the clock finding the server.
  const misses = shown.filter(s => s.tick > 20 && truth[s.tick]).map(s => Math.hypot(s.x - truth[s.tick].x, s.y - truth[s.tick].y));
  const off = []; let jumps = 0, longest = 0, back = 0;
  for (const e of eyes) {
    const base = Math.floor(e.tick), a = truth[base], b = truth[base + 1];
    if (e.tick < 20 || !a || !b) continue;
    const part = e.tick - base, vx = b.x - a.x, vy = b.y - a.y, speed = Math.hypot(vx, vy);
    off.push(Math.hypot(e.x - a.x - vx * part, e.y - a.y - vy * part));
    let fastest = 9;
    for (let t = base - 2; t <= base + 2; t++) if (truth[t] && truth[t + 1]) fastest = Math.max(fastest, Math.hypot(truth[t + 1].x - truth[t].x, truth[t + 1].y - truth[t].y));
    const over = Math.hypot(e.dx, e.dy) - 1.6 * fastest * FRAME / TICK;
    if (over > 2) jumps++;
    longest = Math.max(longest, over);
    // Just after a turn the eye is still finishing the way it was going; that is not a step backwards.
    const before = truth[base - 2], straight = before && speed > 1 && ((a.x - before.x) * vx + (a.y - before.y) * vy) > 0.9 * speed * Math.hypot(a.x - before.x, a.y - before.y);
    if (straight) back += Math.max(0, -(e.dx * vx + e.dy * vy) / speed);
  }
  return { misses, off, jumps, longest, back, cpu };
}

const at = (values, p) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(p * values.length))] ?? 0;
const round = n => Math.round(n * 10) / 10;
const rows = [];
for (const name of (option('scenarios')?.split(',') ?? Object.keys(SCENARIOS))) {
  for (const profile of chooseProfiles(option('profiles') ?? 'lan,typical,wifi,poor,bursty')) {
    const runs = [];
    for (let i = 0; i < REPEATS; i++) runs.push(await play(SCENARIOS[name], profile, 71 + i));
    const misses = runs.flatMap(r => r.misses), off = runs.flatMap(r => r.off), sum = key => runs.reduce((n, r) => n + r[key], 0);
    rows.push({ scenario: name, link: profile.name, 'miss mean': round(misses.reduce((a, b) => a + b, 0) / misses.length), 'miss p95': round(at(misses, 0.95)), 'miss max': round(Math.max(...misses)),
      'off mean': round(off.reduce((a, b) => a + b, 0) / off.length), 'off p95': round(at(off, 0.95)), jumps: sum('jumps'), longest: round(Math.max(0, ...runs.map(r => r.longest))), back: round(sum('back')),
      'cpu p95 ms': Math.round(at(runs.flatMap(r => r.cpu), 0.95) * 100) / 100 });
  }
}
if (process.argv.includes('--json')) console.log(JSON.stringify(rows));
else console.table(rows);
