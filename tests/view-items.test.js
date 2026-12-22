import { renderedSnapshot } from './helpers/relational.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch } from '../server/match.js';
import { generatedMap } from './helpers/room-harness.js';
import { defaultContent } from '../shared/simulation/content.ts';
import { POTENTIAL_RADIUS as POTENTIAL } from '../shared/view.ts';
import { addItems } from '../shared/simulation/ground-items.ts';
import { distance } from '../shared/simulation/geometry.ts';
import { itemId } from './helpers/item-identity.js';

// #641: the core finds a view's items through a grid. The grid may only spare testing items out of
// reach; the potential-visibility rule still decides, so a view holds exactly what the whole-list filter gives:
// nothing hidden gained, nothing visible lost.
test('a player view holds exactly the items within potential visibility, in list order (#641)', async () => {
  const match = await createMatch(4217, undefined, generatedMap(9), defaultContent());
  try {
    const s = match.diagnosticState;
    // A ring at the view's edge around each player's start, a hair inside, on and outside it, so movement carries
    // items across the edge in every direction. Added after the map's own items, so their order is tested too.
    // The ring's IDs are kept here: an opened container's item has a core ID and no label (#1468 slice 3).
    let serial = 0;
    const edge = new Set();
    for (const p of s.players) for (let k = 0; k < 24; k++) {
      const angle = k * Math.PI / 12, r = POTENTIAL + [-1e-9, 0, 1e-9, -40, 40][k % 5], id = itemId(s, `edge${serial++}`);
      edge.add(id);
      addItems(s, { id, kind: 'med', x: p.x + r * Math.cos(angle), y: p.y + r * Math.sin(angle) });
    }
    match.start();
    let frame = match.frame(), compared = 0, edgeIn = 0, edgeOut = 0;
    for (let tick = 0; tick < 240 && match.phase === 'live'; tick++, match.advance(), frame = match.frame()) {
      const hydrated = renderedSnapshot(s.map, frame);
      for (const p of hydrated.players) {
        const expected = hydrated.items.filter(i => distance(p, i) < POTENTIAL).map(i => i.id);
        const view = match.view(match.watching(p.id)), shown = view.items.map(i => i.id);
        assert.deepEqual(shown, expected, `tick ${frame.tick} player ${p.id}`);
        const carried = new Set(shown);
        for (const body of view.bodies ?? []) if (body.owner.kind === 'item') assert.ok(carried.has(body.owner.itemId), `body without its item`);
        for (const i of frame.items) if (edge.has(i.id)) carried.has(i.id) ? edgeIn++ : edgeOut++;
        compared++;
      }
    }
    assert.ok(compared > 500 && edgeIn > 0 && edgeOut > 0, 'views were compared on both sides of the edge');
    // The directed view is unculled: every item.
    assert.deepEqual(match.view({ kind: 'dev' }).items.map(i => i.id), frame.items.map(i => i.id));
  } finally { match.dispose(); }
});
