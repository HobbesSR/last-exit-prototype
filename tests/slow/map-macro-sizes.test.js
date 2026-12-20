import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LARGER_CASES, sweepMap } from '../../map/tools/sweep.mts';

/**
 * Macro at the larger authored sizes, layout through briefs, against the committed chain
 * baseline (#821) and one slow-tier pin (#2119). This file keeps both sizes on `main`'s slow
 * tier, where the root `map-library-24` and `-36*` files used to build whole maps for it. Macro's
 * own placement, proof and set-piece checks at these sizes are in `map/macro/tests/slow/chain-content`;
 * what builders make of these sizes' briefs is `micro-large-briefs`.
 */
const BASELINE = JSON.parse(readFileSync(new URL('../../map/tools/fixtures/chain-baseline.json', import.meta.url), 'utf8'));

// The full sweep keeps the retry-heavy size-36-1. Recapture this extra pin as in tests/fixtures/README.md.
const size36Third = {
  layout: '3b878df9ae2fe01d',
  declaredGrid: 'aa4f257c82823c0a',
  resolved: '3b017bffe6a7a0d8',
  regions: '4c398f2825ea5941',
  proof: '8293610ed76b9620',
  zones: 'dddc1b372a1c13db',
  briefs: '5d6082af6f55edbb',
};

for (const [id, seeds] of [
  ['macro-24x12', ['size-24-1', 'size-24-2']],
  ['macro-36x18', ['size-36-2', 'size-36-3']],
]) {
  const sweepCase = LARGER_CASES.find(candidate => candidate.id === id);
  assert.ok(sweepCase, `Missing macro sweep case: ${id}`);
  for (const seed of seeds) test(`${id}/${seed}: layout and briefs match their pin`, () => {
    const expected = seed === 'size-36-3' ? size36Third : BASELINE.entries[`${id}/${seed}`];
    assert.deepEqual(sweepMap(sweepCase, seed).entry, expected);
  });
}
