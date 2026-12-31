import assert from 'node:assert/strict';
import test from 'node:test';
import { createGame, disposePhysics } from '../../shared/simulation.ts';
import { defaultContent } from '../../shared/simulation/content.ts';
import { factName } from '../../shared/enum-tables.ts';
import { generatedMap } from '../helpers/room-harness.js';
import { startGame } from '../../shared/simulation/tick.ts';
import { stepTick } from '../../shared/simulation/tick-step.ts';
import { checkFrame, checkKept, checkKnowledge } from '../helpers/tick-frame.js';

// A whole bot match on the new tick's path (27.3 "Node adapter (3d.2)"), on the pregenerated room arena (#849), so no
// map is generated here. The match runs on an in-process session with today's default content to its end. Each tick's
// frame (27.3 "Frames (3d.3)") is held to the snapshot's poses, what each view says its player knows to the core's cues
// every tick and to its memory wherever a tick's discovery changed it, and the last frame to one made afresh. The cheap witness is ../tick-adapter.test.js.

/** One whole match on arena 9, checked every tick; the count of each fact kind. Run once, shared by the cases below. */
let played;
function play() {
  return played ??= (async () => {
    const map = generatedMap(9);
    // With triggered traps and freeze, seed 9 leaves nobody at a pod. Keep the
    // same stored arena and use a match seed with multiple escapes (#2248).
    const s = await createGame(4217, map, defaultContent());
    try {
      const session = startGame(s), { match, room } = session, facts = new Map(), left = [];
      const words = s.players.map(p => match.ids.actorOfPlayer.get(p.id));
      let t;
      while ((t = stepTick(session))) {
        for (const e of t.changes.events) { const kind = factName(e.fact.kind); facts.set(kind, (facts.get(kind) ?? 0) + 1); };
        // Memory is decoded for those the tick's discovery names, and for everyone every hundredth tick and at the end.
        const learned = new Set([...t.discovery.gates, ...t.discovery.samples].map(x => x.actor));
        const whole = t.tick % 100 === 0 || s.phase !== 'live';
        checkKnowledge(s, t.tick, p => whole || learned.has(match.ids.actorOfPlayer.get(p.id)));
        const frame = room.frame();
        checkFrame(frame, match.snapshot(), t.tick, words);
        left.push(...frame.events.filter(e => e.kind === 'pod_powered' && e.tick === t.tick).map(e => e.slotsRemaining));
      }
      checkKept(s);
      return { phase: s.phase, facts, left };
    } finally { disposePhysics(s); }
  })();
}

test('a whole bot match keeps its frames and views\' knowledge equal to the match', async () => {
  const { phase, facts, left } = await play();
  // It ran to its end, and the bots played: they picked up loot, charged cells and reached the pods.
  assert.equal(phase, 'finished');
  assert.ok(facts.get('pickup') && facts.get('cellCharged') && facts.get('escaped'), JSON.stringify([...facts]));
  // Each escape says how many slots are left over every exit after it.
  assert.equal(left.length, facts.get('escaped'));
  assert.ok(left.every((slots, i) => slots === left[0] - i), left.join());
});

// The body ceiling leaves most of this arena's loot at its stored spot. Claims read those records (#1301).
test('contestants arm themselves and fire', async () => {
  const { facts } = await play();
  assert.ok(facts.get('shotFired'), JSON.stringify([...facts]));
});
