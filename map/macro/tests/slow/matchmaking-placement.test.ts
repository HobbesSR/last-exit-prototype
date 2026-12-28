import test from "node:test";
import assert from "node:assert/strict";
import { placer } from "../../src/chain/placement.ts";
import type { PlacementAttempt } from "../../src/chain/placement.ts";
import { AUTHORED_CHAIN_LIBRARIES } from "../../src/chain/bundled-library.ts";
import { checkpointEndsLibrary } from "../../src/chain/checkpoint-ends.ts";

test("matchmaking seed places after the first 50 streams", () => {
  // The authored districts, not the compiled irregular ones: with those this seed places on its ninth stream (#2163).
  // Checkpoint ends and three exits, as a live 12 × 6 room has (#2211).
  const attempts: PlacementAttempt[] = [];
  const layout = placer({ openFace: true, attempts: (attempt) => attempts.push(attempt) })(
    "884406802",
    { mode: "game", zoneWidth: 12, zoneHeight: 6, exitCount: 3, contestantCount: 8, hunterCount: 3 },
    checkpointEndsLibrary(AUTHORED_CHAIN_LIBRARIES[0]!),
  );

  assert.equal(attempts.length, 53);
  assert.ok(attempts.slice(0, -1).every(attempt => attempt.outcome.startsWith("set piece ") && attempt.nodes === 0));
  assert.equal(attempts.at(-1)?.outcome, "placed");
  assert.equal(layout.seed, "884406802");
  assert.ok(layout.slots.length > 0);
});
