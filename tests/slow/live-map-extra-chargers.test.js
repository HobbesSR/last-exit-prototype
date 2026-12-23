import test from 'node:test';
import assert from 'node:assert/strict';
import { liveChainParams, liveMapFromBuilt } from '../../map/live.ts';
import { generate } from '../../map/chain.ts';
import { composeRegions } from '../../map/micro/compose.ts';
import { buildRegion } from '../../map/micro/region-types.ts';
import { defaultContent } from '../../shared/simulation/content.ts';
import { disposePhysics, setInput, step } from '../../shared/simulation.ts';
import { identifyItems } from '../helpers/item-identity.js';
import { now, stagePhysics } from '../helpers/scenario.js';

// Chargers a plant sites besides the map's dedicated ones (#1834, 54.2), through the live adapter and a match, on
// seed 1's map with its plants rebuilt as works. Seed 1 has four, so their order and ids matter.

const results = generate('1', liveChainParams()).results.map(result => result.brief.type === 'plant'
  ? buildRegion({ ...result.brief, parameters: { ...result.brief.parameters, plantLayout: 'works', extraChargers: 1 } }) : result);
const plants = results.filter(result => result.brief.type === 'plant').map(result => result.brief.id);
const without = kind => composeRegions(results.map(result => ({ ...result, coreElements: result.coreElements.filter(site => site.kind !== kind) })));
const works = liveMapFromBuilt(1, composeRegions(results)), dedicated = liveMapFromBuilt(1, without('extra-charger'));
const extra = works.chargers.slice(dedicated.chargers.length);

test('extra chargers follow the dedicated ones, and leave every other order and id alone', () => {
  assert.ok(plants.length > 1, 'seed 1 has several plants');
  assert.deepEqual(works.chargers.slice(0, dedicated.chargers.length), dedicated.chargers);
  assert.deepEqual(works.stations, dedicated.stations);
  assert.deepEqual(works.exits.map(({ x, y }) => ({ x, y })), dedicated.exits.map(({ x, y }) => ({ x, y })));
  assert.deepEqual(extra.map(charger => charger.nodeId).sort(), [...plants].sort(), 'one in each plant');
  const ids = [...works.chargers, ...works.stations].map(site => site.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('an extra charger cannot stand in for a missing dedicated one', () => {
  assert.throws(() => liveMapFromBuilt(1, without('charger')), /needs a charger/);
});

test('a gladiator transits out and back by station id on a map with extra chargers', async t => {
  const content = { ...defaultContent(), transit: 'selectable' }, map = structuredClone(works);
  const [first, , third] = map.stations;
  const { s, players: [g] } = await stagePhysics(map, { content, actors: [{ role: 'gladiator', bot: false, x: first.x, y: first.y },
    { role: 'contestant', bot: false, x: extra[0].x, y: extra[0].y }] });
  t.after(() => disposePhysics(s));
  let seq = 0;
  const near = station => Math.hypot(now(s, g).x - station.x, now(s, g).y - station.y) < 1;
  setInput(s, g.id, { seq: ++seq, transit: third.id }); step(s);
  assert.ok(near(third), 'out to the station it named');
  // The wall has not reached the first station when the cooldown ends, so it can still be named.
  while (now(s, g).railCd > 0) step(s);
  setInput(s, g.id, { seq: ++seq, transit: first.id }); step(s);
  assert.ok(near(first), 'and back to the one it left');
});

test('a contestant bot charges at a plant, and a hunter bot goes to look', async t => {
  const map = structuredClone(works), at = extra[1];
  map.items = []; map.containers = [];
  const { s, players: [c, g] } = await stagePhysics(map, { content: defaultContent(), actors: [
    { role: 'contestant', x: at.x, y: at.y }, { role: 'gladiator', x: at.x + 1500, y: at.y }] });
  t.after(() => disposePhysics(s));
  s.traps = [];
  c.shield = 1000000;
  c.inventory[0] = { kind: 'cell', charge: 0, instanceId: 'carried-cell', lineageId: 'carried-cell' };
  identifyItems(s);
  let charged = -1, closest = Infinity;
  for (let i = 0; i < 1800 && closest > 200; i++) {
    step(s);
    if (charged < 0 && now(s, c).inventory[0]?.charge === 1) charged = i;
    if (charged >= 0) closest = Math.min(closest, Math.hypot(now(s, g).x - at.x, now(s, g).y - at.y));
  }
  assert.ok(charged >= 0, 'the bot charged its cell');
  assert.ok(closest <= 200, `the hunter came within ${closest.toFixed(0)} units of the station`);
});
