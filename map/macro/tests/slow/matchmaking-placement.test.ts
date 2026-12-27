import test from "node:test";
import assert from "node:assert/strict";
import { placer } from "../../src/chain/placement.ts";
import type { PlacementAttempt } from "../../src/chain/placement.ts";
import { CHAIN_LIBRARY } from "../../src/chain/bundled-library.ts";

test("matchmaking seed places after the first 50 streams", () => {
  // Use the bundled checkpoint ends and three exits, as a live 12 × 6 room does (#2211).
  const attempts: PlacementAttempt[] = [];
  const layout = placer({ openFace: true, attempts: (attempt) => attempts.push(attempt) })(
    "884406802",
    { mode: "game", zoneWidth: 12, zoneHeight: 6, exitCount: 3, contestantCount: 8, hunterCount: 3 },
    CHAIN_LIBRARY,
  );

  assert.equal(attempts.length, 53);
  assert.ok(attempts.slice(0, -1).every(attempt => attempt.outcome.startsWith("set piece ") && attempt.nodes === 0));
  assert.equal(attempts.at(-1)?.outcome, "placed");
  assert.equal(layout.seed, "884406802");
  assert.ok(layout.slots.length > 0);
});
