import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegion } from '../../map/micro/region-types.ts';
import { elementShapes } from '../../map/micro/geometry.ts';
import { validateFillConstraints } from '../../map/micro/margins.ts';
import { validatePortalReach } from '../../map/micro/portals.ts';
import { chainBrief, chainFixtures, reorderedBrief, SIZE } from './chain-briefs.js';
import { MASKS } from './plant-fixtures.js';

/**
 * What every registered builder owes any brief the chain can hand it (20.6, 20.9), run over
 * chain-like fixtures (`tests/helpers/chain-briefs.js`): cleared strips inside the owned
 * cells, concave and holed masks, many portals, hints, a playable area past the owned cells.
 * The contract runs from two fast files, split for the 15 s budget (31): the scatter types on a
 * live cord (`micro-builder-contract-cord`) and every other type (`micro-builder-contract`). A
 * builder under development runs only its own type, in seconds:
 *
 *   node --test --test-name-pattern=plant tests/micro-builder-contract*.test.js
 *
 * `BUILDER_SEEDS=<n>` runs seeds 1 to `n` on each fixture instead of `FAST_SEEDS`, a deeper sweep
 * for a builder change (31). Seeds 1 to 20 took about 70 s across every type.
 *
 * Budget (31: 15 s fast tier): six fixtures of 224 to 660 cells at one seed, two builds a case
 * (the second in another cell order), then #490's nine plant builds. One seed is the witness:
 * every promise below is checked per build, so a second seed repeats the same claims on the
 * same fixtures, and `tests/slow/micro-builder-contract-sweeps` runs it (`SLOW_SEEDS`, #807).
 * A build's cost grows faster than its region's cells (a 40 × 30 region cost five times a
 * 24 × 18), so the fixtures' sizes are what keep the seventeen types affordable.
 * `npm run test:times` checks.
 */
const FAST_SEEDS = [1];
export const SLOW_SEEDS = [2];
const fastSeeds = (() => {
  const text = process.env.BUILDER_SEEDS;
  if (text === undefined) return FAST_SEEDS;
  if (!/^[1-9]\d{0,3}$/.test(text)) throw new RangeError(`BUILDER_SEEDS must be a whole number from 1 to 9999, not "${text}".`);
  return Array.from({ length: Number(text) }, (_, i) => i + 1);
})();

/**
 * Parameters that make a type use its features on every fixture instead of by chance, so a
 * fixture that never meets a feature cannot pass for having met it. Types absent here have
 * none that thins their content.
 */
const FORCED = {
  park: { density: 1, hedges: 1 },
  rubble: { density: 1 },
  ruins: { density: 1 },
  cover: { density: 1 },
  compound: { gates: 4 },
  // Exercise an explicit kit request (#1659), now opt-in for authored maps (#2211).
  arrival: { starterTools: 8 },
};

/** The core elements a type sites, requested as the chain's class rule would (51.11 "Core elements"). */
const CORE = {
  arrival: { spawn: 3 },
  departure: { exit: 1, 'hunter-spawn': 1 },
  charging: { charger: 1 },
  transit: { warp: 1 },
};

/**
 * A curve for the `edge` type to stand its wall along (#2225), which only a rounded map's briefs carry: two panels
 * over the fixture's north side, with a turn between them.
 */
function outlineOver(cells) {
  const xs = cells.map(c => c.x), top = Math.min(...cells.map(c => c.y)), left = Math.min(...xs), right = Math.max(...xs) + 1;
  return [[[left - 2, top + 2], [(left + right) / 2, top], [right + 2, top + 2]].map(([x, y]) => ({ x: x * SIZE, y: y * SIZE }))];
}

/** Types that build no geometry by design: `open` is empty ground and offers no loot (20.6). */
const BUILDS_NOTHING = new Set(['open']);

/** What a build is, apart from the brief it echoes: what must not change with the brief's cell order. */
const content = result => JSON.stringify({ elements: result.elements, coreElements: result.coreElements, loot: result.loot, manifest: result.manifest });

/** Build a brief and check the cheap promises: it builds, and its geometry stays in the fill area. */
function build(brief) {
  let result;
  try {
    result = buildRegion(brief);
  } catch (error) {
    return { found: [`throws: ${error.message}`] };
  }
  const fill = validateFillConstraints(result.brief, result.elements.flatMap(e => elementShapes(e, true)));
  return { result, found: fill.length ? [`leaves the allowed fill area: ${fill.join(' ')}`] : [] };
}

/**
 * The result, and the problems one build has: empty when it keeps every promise a builder owes.
 * The core elements asked for are the brief's own, so a stored chain brief checks the same way
 * as a fixture (`tests/slow/micro-large-briefs.test.js`). That file turns off `reach` and
 * `reorder`: on its largest briefs the thorough search costs up to 80 s where the build costs one.
 */
export function checkBrief(brief, { reach = true, reorder = true } = {}) {
  const { result, found } = build(brief);
  if (!result) return { found };
  // The promise as map diagnosis checks it: the thorough search, which retries only grid misses, so
  // cords a live witness finds between pieces off the grid count (20.10).
  const errors = reach ? validatePortalReach({ ...result.brief, blockers: result.elements.flatMap(e => elementShapes(e)) }, { search: 'thorough' }).errors : [];
  if (errors.length) found.push(`breaks the portal promise: ${errors.join(' ')}`);
  if (result.manifest.cells !== brief.cells.length) found.push(`manifest counts ${result.manifest.cells} cells of ${brief.cells.length}`);
  const asked = Object.values(brief.coreElements ?? {}).reduce((sum, count) => sum + count, 0);
  const count = kind => result.coreElements.filter(site => site.kind === kind).length;
  const toolSites = count('starter-tool'), extras = count('extra-charger'), sited = result.coreElements.length - toolSites - extras;
  if (sited !== asked) found.push(`sites ${sited} of ${asked} core elements`);
  const tools = brief.parameters?.starterTools ?? 0, extraChargers = brief.parameters?.extraChargers ?? 0;
  if (toolSites !== tools) found.push(`sites ${toolSites} of ${tools} starter tools`);
  // A works with no room for its court sites none (54.2).
  if (extras > extraChargers) found.push(`sites ${extras} of ${extraChargers} extra chargers`);
  // The second build must equal the first. If it doesn't, a third on the original brief says why.
  if (reorder && !found.length) {
    try {
      if (content(buildRegion(reorderedBrief(brief, brief.seed))) !== content(result)) found.push(content(buildRegion(brief)) === content(result)
        ? 'builds differently when the brief lists its cells in another order' : 'builds differently each time from the same brief');
    } catch (error) {
      found.push(`throws on the same cells in another order: ${error.message}`);
    }
  }
  return { result, found };
}

/** One test per type: the promises of a builder over every fixture at each of `seeds`. */
export function contractTests(types, seeds = fastSeeds) {
  for (const type of types) {
    test(`builder contract: ${type}`, () => {
      const found = [], built = new Set();
      let cases = 0;
      for (const fixture of chainFixtures()) for (const seed of seeds) {
        const brief = chainBrief({ ...fixture, id: `${type}-${fixture.name}`, seed, type, parameters: FORCED[type], coreElements: CORE[type] });
        if (type === 'edge') brief.outline = outlineOver(brief.cells);
        const checked = checkBrief(brief);
        for (const problem of checked.found) found.push(`${fixture.name}, seed ${seed}: ${problem}`);
        if (checked.result?.elements.length) built.add(fixture.name);
        cases++;
      }
      assert.deepEqual(found, [], `${cases} builds`);
      // A fixture a type builds nothing on proves nothing about it. The roomy ones hold every type's content.
      if (!BUILDS_NOTHING.has(type)) for (const { name, roomy } of chainFixtures())
        if (roomy) assert.ok(built.has(name), `${type} built no geometry on ${name}: the fixture no longer exercises it`);
    });
  }
}

/** Seeds 1 to `seeds` at each strip offset. The fast tier runs three; tests/slow/micro-plant-promise.test.js all forty. */
export function assertStripsBuild(seeds) {
  const [cells, portals] = MASKS.field;
  const found = [];
  for (const y of [6, 13, 21]) for (let seed = 1; seed <= seeds; seed++) {
    const brief = chainBrief({ id: `strip-${y}`, seed, type: 'plant', cells, portals,
      internal: [{ axis: 'h', x: 0, y, length: 40 }, { axis: 'v', x: 11 + y, y: 0, length: 30 }] });
    for (const problem of build(brief).found) found.push(`strip y ${y}, seed ${seed}: ${problem}`);
  }
  assert.deepEqual(found, [], `${3 * seeds} builds`);
}
