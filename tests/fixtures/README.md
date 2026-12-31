# Frozen behavior baseline

## Physics behavior baseline (#920)

`behavior-physics-1.v8.gz` is the frozen characterization fixture. It freezes what the default
content's physics matches do as of the recapture — currently `content-23` under
`last-exit-0.12-physics`, built by `createGame` — and records which content that was. It is `v8.serialize` of
`{ checkpoint, version, content, arenas, bots, scripted }`, gzipped, because each arena keeps the
portal graph bots plan with, and the graph holds typed arrays that JSON drops.

- `arenas` — seeds 9 and 4217's chain maps at the default live size (12 × 6), each
  `{ map, graph }`, stored so generation moving on never moves the traces.
- `bots` — 100-tick digest blocks over every snapshot (the private `physics` state included)
  and the `c0`, `g0` and directed projections of each seed's whole bot match. The cutover trace also
  hashes the core's opening snapshot and each completed tick, including its inbound queue and changes.
  The current checkpoint table below gives each seed's final tick.
- `scripted` — 20 labelled captures, each with a core snapshot, a recorded frame and four projections,
  from a scene on seed 4217's
  arena: two queued inputs, carried instances merged and used, a physical drop and its automatic
  pickup, a kit channel that heals, a charge channel, a cancel and a full charge, a door opened, refused while occupied and closed,
  a contestant and a gladiator killed, a respawn, a hook pull, a hunter's ability and melee (whose bleed drains
  through the extraction channel and throws blood), transit, extraction and completion. Loot and traps are cleared, every other player stands
  still, and the scene keeps only the arena's first exit, so the one escape completes the match and only the script acts. Each label was checked once by hand to do what it says.

`tests/characterization-physics.test.js` checks the version and content and replays the scripted
trace (1.3 s); `tests/slow/characterization-physics-bots.test.js` replays the bot matches
(31 s). Both run from `tests/characterization-physics-scenarios.js`.

The pinned script and bots always left the retired sneak action off. The test
adapters in `helpers/tick-names.js` and `helpers/frame-order.js` encode that
inactive field in the checkpoint's actor, command and frame order. Remove
those conversions before the #2247 recapture.

Current checkpoint `2163-preview-cut` lands the #2179 batch: both arenas refresh to `types-77` / `chain-live-14` (#2163),
the pin moves to `content-23` (#2215), a player's own view carries `dash` (#2178), roofs hide nothing from bots
(#2185), and gladiators investigate blood from a distance (#2189). The rules version stays `last-exit-0.12-physics`.
From `44607f7b` with this checkpoint's test changes, run `npm run core:build`, then
`node tools/capture-physics-fixture.mjs --checkpoint=2163-preview-cut --refresh-arenas`.

The new arenas move every trace. Before the arenas and pin moved, the scripted trace reproduced `2064-loot-schedules`
exactly, with `dash` left out. All 20 labels were checked again on the new arena, and each falls on the same tick as before.
Healing takes 45 HP to 85, the occupied door stays open, and the contestant escapes at tick 665. The gladiator's melee
still deals 37 in all, now 22 at once and 15 as bleed, where it was 27 and 10. The scene's hook now comes from the
side nearer the map's middle, because the new arena's first spawn is at the west edge.

Both stored matches finished:

| Seed | Final tick | Escapes (exit at tick) | Eliminated | Stranded |
| --- | ---: | --- | ---: | ---: |
| 9 | 3593 | 0 at 3181, 2 at 3510 | 6 | 0 |
| 4217 | 3432 | 2 at 3023, 0 at 3270, 1 at 3432 | 2 | 3 |

`node tools/fixture-bot-escapes.mjs --seeds=1-16` on freshly generated maps separates the maps from the bleed. All 48
matches finished. The first row is `f1f905e0`, whose code already has the bot changes, so it does not measure those.

| Maps and content | Escapes in seed order (1–16) | Escaped | Eliminated | Stranded | Matches with none |
| --- | --- | ---: | ---: | ---: | ---: |
| `types-76`, `content-22` | 1, 2, 3, 2, 1, 0, 1, 1, 0, 0, 3, 2, 2, 1, 3, 3 | 25 | 99 | 4 | 3 |
| `types-77`, `content-22` | 2, 1, 0, 1, 1, 1, 2, 3, 3, 0, 2, 2, 3, 3, 3, 2 | 29 | 91 | 8 | 2 |
| `types-77`, `content-23` | 1, 1, 0, 1, 2, 1, 2, 3, 2, 0, 2, 1, 3, 2, 3, 2 | 26 | 95 | 7 | 2 |

- Arenas SHA-256 `9b1df2fa01f6548e5959c4c2e1e0551d681e54aa6eb53b2e35d43ae98d802a8a`
- Scripted JSON SHA-256 `d0a631fee3ad33a01f08d219092659726ecb9e400f04d0e80262f65e638302df`
- Gzip SHA-256 `e696bce5d6b5bb24623f0b44819dd80013f8304717d53011daabc3da79186874`

Previous checkpoint `2064-loot-schedules` migrated the stored live maps and private trunk
rows to schema 51 and adapter 102. From `51618bfb`, run `npm run core:build`, then
`node tools/capture-physics-fixture.mjs --checkpoint=2064-loot-schedules --refresh-arenas`.
The pin was `content-22` under `last-exit-0.12-physics`. Both maps and graphs compare
deeply equal to the previous checkpoint after updating the generator to `chain-live-12`,
renaming container `table` to `schedule` and giving all 17 trunks `['common']`.

All 20 scripted frames and views match. The only differences in the core snapshots
are the removal of `face.common` and the new `roll.labels` on trunks.
Seed 9 ends at tick 3567 and differs in the block ending at 100. Seed 4217 ends at
tick 4649 and differs in blocks ending at 100, 700 and 800. To audit, restore
`face.common: true` and `roll.labels: []` only in the trunk rows returned by
`traceActors` for hashing the opening state and completed changes. All 83 bot
blocks then match `2038-gladiator-clearance`. The new draws agreed with the old
tier-zero pool for each stored trunk key over seeds 0 through 999 on each of
`content-20`, `content-21` and `content-22`.

- Arenas SHA-256 `092ddf7804e176e344714def4a29dbcfeb3f2d3ecaecd4f2f9c39cbbe7fef542`
- Scripted JSON SHA-256 `26b9e3327dee35b59f639db0879d7822fb6ecd3aa4bf840ee76276a4bc5eac0c`
- Gzip SHA-256 `e617f384d7a9aba8e8c2a05b5cd1a35165ff057463acb68b59db6b85fb37bc4e`

Previous checkpoint `2038-gladiator-clearance` records the gladiator navigation change
from #2037 on `127a186a` (#2039). The content pin advances to `content-22`. The physics
rules version stays `last-exit-0.12-physics`. To reproduce from that commit, change
`CONTENT` in `tests/characterization-physics-scenarios.js` to `content-22`, run
`npm run core:build`, then `node tools/capture-physics-fixture.mjs --checkpoint=2038-gladiator-clearance`.
The two stored arenas and portal graphs carry forward from `1986-loot-trunks-styles`.
Both compare deeply equal after deserialization. The capture tool hashes the V8
serialization, whose bytes can change when the same data is serialized again.

`node tools/compare-physics-fixture.mjs <old> <new>` found all 20 scripted captures
identical across core state, frames and views. Both bot traces first differ in the
block ending at tick 100. Both matches finished. `node tools/fixture-bot-escapes.mjs`
reported these outcomes on the stored arenas:

| Seed | Final tick | Escapes (exit at tick) | Eliminated | Stranded |
| --- | ---: | --- | ---: | ---: |
| 9 | 3567 | 2 at 3453, 1 at 3567 | 6 | 0 |
| 4217 | 4649 | 2 at 3694, 0 at 3955, 1 at 4649 | 3 | 2 |

On freshly generated maps, `node tools/fixture-bot-escapes.mjs --seeds=1-16`
finished all 16 matches under each pin. Escapes fell on ten seeds and rose on one.
Five matches ended with zero escapes under `content-22`, up from one under `content-21`.

| Content | Escapes in seed order (1–16) | Escaped | Eliminated | Stranded |
| --- | --- | ---: | ---: | ---: |
| `content-21` | 3, 3, 3, 2, 3, 1, 0, 1, 3, 2, 2, 2, 3, 3, 3, 3 | 37 | 77 | 14 |
| `content-22` | 0, 2, 0, 2, 3, 1, 0, 0, 2, 1, 3, 1, 2, 1, 0, 3 | 21 | 107 | 0 |

- Arenas SHA-256 `27a1ecfd223e5659113e3f660e0ce6a95492ac17b7d9fd0961e25387bc47334f`
- Scripted JSON SHA-256 `9aa3f75b5732851167d41656f10a394364e92343284ea986d3f269eee7a9a2a7`
- Gzip SHA-256 `eaa8b09a70e637c2370a0b340a6d214f0cbb912a4a06dce7c9854ff71fe87ec9`

Previous checkpoint `1986-loot-trunks-styles` refreshes both arenas and graphs for #1986
(`626426e2`, `types-76`, `chain-live-11`, `content-21`). Rebuild the core, then run
`node tools/capture-physics-fixture.mjs --checkpoint=1986-loot-trunks-styles --refresh-arenas`.
Compared with the first #2034 capture at `c70f4796`, the only arena change is the
rename of 70 freight lid colours to `freightPaint`. Both bot traces and the scripted
captures match exactly.

The arenas, item IDs and six-slot snapshot weights move the traces. Comparing with
`1965-region-cut` changes all 20 core captures and frame/view pairs. All 20 labels
remain in order. Healing takes 45 HP to 85, the occupied door stays open, and the
contestant escapes at tick 665 with 48 HP.

`node tools/fixture-bot-escapes.mjs` reports exits 0, 2 and 1 at ticks 3143, 3356 and 3885 on
seed 9 (three escaped, four eliminated, one stranded). Seed 4217 spent exits 2 and 0 at
ticks 3312 and 3676 (two escaped, six eliminated).
Both finished. The [four-seed comparison](../../docs/42.99-region-pilots.md#combined-adoption-1986-2026-12-18)
uses freshly generated arenas on both sides.

- Arenas SHA-256 `0a1990b7cc7ce786e1d1aedeb82fe6cddac954a748a37845f2aca5884611ddca`
- Scripted JSON SHA-256 `9aa3f75b5732851167d41656f10a394364e92343284ea986d3f269eee7a9a2a7`
- Gzip SHA-256 `a5d9c5f32b5810d418da51f2d12ce7c834bb255d9f02bab21d17944d43a9ab64`

Previous checkpoint `1965-region-cut` refreshes both arenas and graphs on
`4763e575` for #1965 (`types-74`, `chain-live-10`). Run
`node tools/capture-physics-fixture.mjs --checkpoint=1965-region-cut --refresh-arenas`.
The new geometry and item IDs move all 20 core and frame/view pairs. The same
20 events occur in order, including healing from 45 to 85 HP, the occupied
door refusing to close and extraction completing at tick 665 with 48 HP.

With `node tools/fixture-bot-escapes.mjs`, seed 9 spent exits 2, 1 and 0 at
ticks 3072, 3189 and 3658 (3 escaped, 3 eliminated, 2 stranded). On seed
4217 one escaped through exit 0 at tick 5708 and seven were eliminated.
Both matches finished. The version, shipped content and bot planner match #1903.

- Arenas SHA-256 `ae9c025c404011684aec1171adb42d8711b1646713f31d6c1bfd87f7a2641307`
- Scripted JSON SHA-256 `2de30c64c84b6de3b2bac325441f0c91181557cd86b0b20b98ce47b4e5999ddb`
- Gzip SHA-256 `8f7828b579d00aff9ce377b7b189bf6f9a51f961d5206ebf6d3131888256a4b2`

Previous checkpoint `1903-crowns-and-arenas` closes #1903. Captured on `551b4969`
with `node tools/capture-physics-fixture.mjs --checkpoint=1903-crowns-and-arenas --refresh-arenas`.
Both 12 × 6 arenas and their graphs use `chain-live-9` and `types-73` (#1963).
Tree crowns conceal actors and containers (#1902), so the replay bot planner advances
to 7 ([26.1](../../docs/26.1-schema-history.md#schema-23-bot-command-checkability-1321)).
The archived map carries the geometry and the planner identifies changed bot decisions.
The solver, recording schema and content retain their versions. Both bot traces run again,
including seed 4217, previously skipped for crown concealment.

`node tools/compare-physics-fixture.mjs <old> <new>` found changes at all 20 core
captures and all 20 frame and view pairs. The ordered labels and their outcomes held.
The kit healed 45 to 85 HP, the door stayed open while occupied and then closed,
both deaths added eight blood drops each, and the player finished extraction at tick
665 with 48 HP. `node tools/fixture-bot-escapes.mjs` on the old checkpoint at
`7f43606c` (before #1902) and on this capture gave these exit indices in tick order.

| Seed | Previous exit @ tick | New exit @ tick | New outcome |
| --- | --- | --- | --- |
| 9 | 0 @ 2895, 2 @ 2907, 1 @ 3038 | 0 @ 2902, 2 @ 3030, 1 @ 3791 | 3 escaped, 4 eliminated, 1 stranded |
| 4217 | 0 @ 3939 | 0 @ 3088, 2 @ 3212, 1 @ 3354 | 3 escaped, 5 eliminated |

With `--seeds=1-16` on freshly generated maps, escapes went from 22 to 27.
Seeds 6, 8, 13 and 16 had no escapes before, and only seed 11 had none after.
This compares the combined cut. The sample includes both sight and map changes.

- Serialized arenas SHA-256 `22356d29fd24714c0fb59cfc2cdb24e1e8a2d1c82c29fdd3c491631fdfd5d6d5`.
- Scripted JSON SHA-256 `bef57f3d929898fb581c2c95589971e446f2356044e8cccaafecd0375ed51073`.
- Gzip SHA-256 `5e5e9dc7a651c8ddf971c009c014b135ca8fa36d92829518c771050b73b49a7b`.

Previous checkpoint `1671-combined-cut` closes the physics recapture batch (#1671) in one PR with the match-content
batch (#1788) and the region-types batch (#1656), as Corey decided on 2026-12-13
([31.3](../../docs/31.3-content-batches-and-recaptures.md#the-frozen-fixture)). It moves the content pin to `content-20`
(manual tool pickup and the explosive barrel's rules) and regenerates both 12 × 6 arenas with `chain-live-9` and
`types-72` (the controlled checkpoint crossing, end-only checkpoint lanes, weak delegated-seam hints and region-placed
explosive barrels). It carries the batch's decided changes: void holes blocking sight (#1606, whose skipped seed 4217
bot match is re-enabled), unarmed starts (#1677) and builder-sited starter tools (#1679). The unmodified live-map,
large-brief and witness tests passed before capture, and the scripted scene's 20 labels held on the refreshed seed 4217
arena (the script asserts each). Every trace moves, as a new arena moves them; continuity is for the combined result
only (Corey: "missing the interim is fine for me").
`node tools/fixture-bot-escapes.mjs` reports seed 9 spending all three exits at ticks 2,895, 2,907 and 3,038 (5
eliminated), and seed 4217 one escape through exit 0 at tick 3,939 (7 eliminated). With `--seeds=1-16` on fresh
12 × 6 maps, pre-PR `main` (`74f07af8`) had 25 escapes and no match without one; this cut has 26 escapes and five
matches without one (seeds 8, 10, 11, 13 and 16). Rerun without the barrel rules
(`content-manual-tool-pickup-1`), seeds 10, 11 and 13 escape again, so the barrels account for three of those five;
seeds 8 and 16 stay without an escape.
The captured arenas' serialized SHA-256 is `86cf5dfb612d95c280967d5cd62f10f5e5e9ccea2144df4a72afe0aee05d6430`.
Scripted JSON SHA-256 `3b53b834a428f435fcbae223e98110cb2955bf6d8a8ada1eef7eeb9d80e16a44`.
Gzip SHA-256 `eabd7bebfd246f509c12c923638319f5f52d508fecb1e882e29945bf730c3f2a`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1671-combined-cut --refresh-arenas`.

Previous checkpoint `1625-content-19` adopts the December 5 playtest rules and closes the physics
recapture batch (#1583). Both 12 × 6 arenas were regenerated with `chain-live-7` and `content-19`,
which supplies the current loot catalogue and the starter tool pickups. Both traces use the 7,200-tick
live size limit. The recapture includes shield consumable removal (#1602), contestant bot projector
pickup and charge reserve (#1603), and the route and objective changes from #1618 (bot planner
version 6, [26.1](../../docs/26.1-schema-history.md#schema-23-bot-command-checkability-1321)).
The unmodified playability and live-map tests passed before capture. All 20 scripted labels were
checked on the refreshed seed 4217 arena. Both deaths produce eight blood drops each, and the
script's one exit is spent at tick 665.
`node tools/fixture-bot-escapes.mjs` reports that both stored matches spent all three exits.
Seed 9 spent exits 2, 0 and 1 at ticks 3,208, 3,368 and 3,529, with 3 eliminated and 2 stranded.
Seed 4217 spent exits 0, 2 and 1 at ticks 3,008, 3,366 and 3,609, with 2 eliminated and 3 stranded.
With `--seeds=1-16` on freshly generated 12 × 6 maps, the `content-18` baseline had 32 escapes
and three matches without an escape. The same seeds with `content-19` had 34 escapes and one
match without an escape. Both runs used the merged core and the live limits for their content.
The captured arenas' serialized SHA-256 is `f7f2e19cbe86252b888deef923cbdc7e337cd1044db041572d46321162e70c9b`
(`089410da40f2886527920749f6a0bcf9b10fb3f351c01ac048be7dc3debd3979` after loading and reserializing).
Scripted JSON SHA-256 `45e4d324ee32a927bd5d484a9f0435ad201744858420377a134c7f6c9f199334`.
Gzip SHA-256 `7cc219158514c05ce4e81e65ee23b10f308b6882d9952328adc90ecb03d53750`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1625-content-19 --refresh-arenas`.

Previous checkpoint `1568-local-avoidance` captures #1568 (#1517) with bot planner version 4 (26):
local dynamic detours (`rust/core/src/tick/bots/dynamic.rs`) add committed open-space lateral passing
and single-file choke yield/pullout retreat, while counting all new clearance checks against the
`192`/`1,536` edge budgets. The arenas are carried forward unchanged (`tools/compare-physics-fixture.mjs`:
arenas equal). The scripted trace differs from `1558-content-17` only in `hitDamaged` fields introduced
on `main` by #1575 (`dba20a33`, which predates this branch and had not yet recaptured the fixture);
no bot-controlled actor moves in `scripted`. In the bot matches, seed 9 runs 3,746 ticks (was 6,167) and
seed 4217 runs 4,519 (was 4,278). `node tools/fixture-bot-escapes.mjs`: seed 9 has 3 escaped, 2
eliminated and 3 stranded, spending all three exits (exits 2, 0, 1 at ticks 3,448, 3,512 and 3,746);
seed 4217 has 2 escaped and 6 eliminated (exits 0 and 2 at ticks 3,954 and 4,519, exit 1 unspent).
The arenas' serialized SHA-256 is `dfc20983a286dac41d1d848e8bcb898b252b6004cccae07aecfbad3d8e1015b8`.
Gzip SHA-256 `2e40340187b8fa6fd8b5d1ffd2d9561c9158f42ac557c8eb4fcb8f5a20372ed2`. Scripted JSON SHA-256
`015d9c4f890c94706bbba20e56cdaeb43616684380732f9e7c16a613e061fbad`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1568-local-avoidance`.

Previous checkpoint `1558-content-17` captures #1558 step 7's adoption under `last-exit-0.12-physics` and `content-17`:
`content-bleed-1`'s bleed, blood, bandage, channelled health kit and burn become the default, with its stand-in values.
It is a deliberate re-baseline, taken last, after `live-map`, `reloading` and `npm test` passed unmodified apart from
the medkit test, which now holds still through the kit's channel. The arenas are carried forward unchanged
(`tools/compare-physics-fixture.mjs`: arenas equal), so only the content moves the traces. The stored arenas predate `chain-live-6`, so their naked sites hold no
bandage; refreshing them is a later physics recapture (31, "Stored maps refresh"). All 20 scripted labels were
rechecked by hand from the frames and core snapshots. They differ from `1538-channel-fire` from `queued-second-spent`
on: the second queued input, with the merged medkit selected, now starts a kit channel (health stays 45) instead of
healing at once. The channel survives the cell's drop and completes before `automatic-pickup` (health 85, the kit
spent), so the merged instance is still used. At `ability-and-melee` the gladiator's melee leaves 10 pending bleed,
which drains during the extraction channel (health 58 to 48) and throws 5 blood drops by `completion`; the contestant
still escapes and the match completes. Every other label holds as before. In the bot matches, seed 9 runs 6,167 ticks
(was 5,934) and seed 4217 4,278 (was 4,117). `node tools/fixture-bot-escapes.mjs`: in each, 3 contestants escaped and
5 were eliminated, spending all three exits; seed 9 at ticks 6,040, 6,092 and 6,167 (exits 2, 0, 1), seed 4217 at
3,780, 3,963 and 4,278 (exits 0, 2, 1). The arenas' serialized SHA-256 is
`dfc20983a286dac41d1d848e8bcb898b252b6004cccae07aecfbad3d8e1015b8`. Gzip SHA-256
`f1d45a331177f4527b898fb998f76c8810f977a93e44b2fc4a01e39153ee7c45`. Scripted JSON SHA-256
`405e7ebeafb0bff570a1de6c6caf6c9178f1e33cbde097b36cf3cb4050487c84`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1558-content-17`.

Previous checkpoint `1538-channel-fire` was `1538-channel-threat` with review 1323's B-04 changes: a bot holding a
channel when a threat comes into sight finishes it and fires at the threat (Corey, 2026-12-03, 17.8), replacing the
step-away; and with a threat in sight its E names a non-channel target or is not pressed, so walking into reach never
starts a channel. The scripted trace and the arenas are unchanged (`tools/compare-physics-fixture.mjs`: arenas equal,
0 core and 0 frame or projection captures changed). The bot matches move: seed 9 runs 5,934 ticks (was 5,750) and seed
4217 4,117 (was 4,195). `node tools/fixture-bot-escapes.mjs`: in each, 2 contestants escaped and 6 were eliminated,
ending with exit 1 unspent; seed 9 through exits 0 and 2 (ticks 5,755 and 5,934), seed 4217 through exits 0 and 2
(ticks 3,610 and 4,117; it had 3 escapes at `1538-channel-threat`). Gzip SHA-256
`8581a8d8fd2408bbf84b6a7abc10873b5a7790d8937d8a0e7a10e616c1572320`. The arenas' and scripted digests are
`1538-goalkeeping`'s. Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1538-channel-fire`.

Previous checkpoint `1538-channel-threat` is `1538-goalkeeping` with review 1322's two B-04 fixes: a threatened bot
holding a channel steps away from the threat when its steering would leave it still, since only movement stops a
channel, and with a threat in sight E near a charger or an exit nominates a closed gate or is not pressed. The scripted
trace and the arenas are unchanged (`tools/compare-physics-fixture.mjs`: arenas equal, 0 core and 0 frame or
projection captures changed). Seed 9's match is unchanged (5,750 ticks; 2 escaped, 6 eliminated, through exits 2 and
0). Seed 4217's moves: 4,195 ticks (was 4,277), and `node tools/fixture-bot-escapes.mjs` shows 3 escaped (was 2), 4
eliminated and 1 stranded, through exits 0, 2 and 1 (ticks 3,438, 4,015 and 4,195), so every exit is spent. Gzip
SHA-256 `473a3adff1cd9b7d84c7c5dc1f08ed7537b2a0f3701d5beea6e48def8540c6c6`. The arenas' and scripted digests are
`1538-goalkeeping`'s. Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1538-channel-threat`.

Previous checkpoint `1538-goalkeeping` is `1538-bot-exit-sight` with bot planner version 3 (26): gladiators goalkeep
every free exit rather than the first (18 B-03), and contestant bots channel only with no threat in sight, a gladiator
or a contestant that attacked them (B-04). The scripted trace and the arenas are unchanged
(`tools/compare-physics-fixture.mjs`: arenas equal, 0 of the 20 core captures and 0 frame or projection captures
changed). The bot matches move: seed 9 now runs 5,750 ticks (was 7,496) and seed 4217 4,277 (was 4,117).
`node tools/fixture-bot-escapes.mjs` shows the same outcomes as before: in each, 2 contestants escaped and 6 were
eliminated, seed 9 through exits 2 and 0 (ticks 5,734 and 5,750) and seed 4217 through exits 0 and 2 (ticks 3,610 and
3,735), ending with exit 1 unspent. Gzip SHA-256 `e0731a8d0bbec22919c018e3e6dc80f98dcaad932bdedaca65bea31addb0300c`.
The arenas, read back from this blob and serialized again, hash to
`dfc20983a286dac41d1d848e8bcb898b252b6004cccae07aecfbad3d8e1015b8`. Scripted JSON SHA-256
`09b24a2e7894dfe0147b7b10bb27ebc8ecf243c9ebdbc5a49de36ba6eec39835`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1538-goalkeeping`.

Previous checkpoint `1538-bot-exit-sight` is `1538-client-exits` with contestant bots learning by sight whether an exit
is spent, as they learn doors (17.8, Corey 2026-12-03), instead of reading the live slots. The scripted trace and the
arenas are unchanged (`tools/compare-physics-fixture.mjs`: all 20 captures equal). The bot matches move: seed 9 now
runs 7,496 ticks (was 8,575) and seed 4217 4,117 (was 4,085). `node tools/fixture-bot-escapes.mjs` shows the same
outcomes as before: in each, 2 contestants escaped and 6 were eliminated, seed 9 through exits 2 and 0 and seed 4217
through exits 0 and 2, ending with exit 1 unspent. Gzip SHA-256
`105111c2dc303742d5444aa335f58d3e1cf6b19aec0007f7626332490f26bdcf`. The arenas' and scripted digests are
`1538-client-exits`'s.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1538-bot-exit-sight`.

Previous checkpoint `1538-client-exits` is `1538-three-exits` with #1538's client step, a projection-only change: the
own `charging` became `channel` (the target, `started` and `until`), frames gained each exit's `exitSlots`, and
`cellChargeTicks` left snapshots. `node tools/compare-physics-fixture.mjs <old> <new>` shows all 20 scripted core
snapshots byte-identical, every frame and projection equal once those four fields are set aside, the arenas equal
(carried forward), and the bot matches running the same 8,575 and 4,085 ticks. No Rust or core input changed, so the
bot traces' core change lists are the previous checkpoint's; their digests move because they also hash frames and
views. The scripted scene now also asserts the station and exit channels and the spent exit at `completion`. The
arenas, read back from this blob and serialized again (`sha256(serialize(deserialize(gunzip(blob)).arenas))`), hash to
`94aa5c3b8813f71d172cdd9104b208b24e43e1b0d8a4f93eff7525abd96ad0bc`; they are deeply equal to the previous
checkpoint's. (The capture tool printed `dfc20983…`, the digest of the arenas as it held them in memory, which a reader
of the blob cannot reproduce.) Gzip SHA-256
`b4d6657a540658bf5d3e5902f96b7211634b1d16199cc03feb3fb6f5f6219e8b`. Scripted JSON SHA-256
`09b24a2e7894dfe0147b7b10bb27ebc8ecf243c9ebdbc5a49de36ba6eec39835`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1538-client-exits`.

Previous checkpoint `1538-three-exits` captures #1538's stack (channel core #1541 and departure's three exits) under
`last-exit-0.12-physics` and `content-16`, with refreshed stored arenas (`types-70`, `chain-live-5`): charging and
escaping are 3 s channels, a battery holds whole charges, and each live map has three single-slot exits. The arenas
were refreshed because the stored ones had one exit. The scripted scene keeps only its arena's first exit, so the
one scripted escape still completes the match. Each of the 20 labels was rechecked by hand on the refreshed seed
4217 arena (review 1316), from the frames and the core snapshots: the two queued inputs spent one per tick; the drop and
its automatic pickup; a station channel at `charging`, cleared by `charge-cancel`, and one charge at `charged`; the door
opened, held open while occupied and closed; the contestant eliminated and the gladiator respawning, then active; a
pulling hook; the ability's damage with slash and scan; transit's rail effects; an exit channel at `extraction`; and at
`completion` the contestant escaped, the exit's slot spent, the match finished and the others stranded. Making bots head
for an exit they have discovered (review 1316) left both bot traces, the scripted trace and the arenas unchanged, so
this capture stands. In the bot matches, bots charge and escape through separate exits:
seed 9 ran 8,575 ticks (2 escaped, through exits 2 and 0, and 6 eliminated) and seed 4217 ran 4,085 ticks (2 escaped,
through exits 0 and 2, and 6 eliminated). Both end with no active contestant and one exit unspent;
`tests/slow/live-map.test.js` shows the all-spent ending with gladiators neutralized. The arenas' serialized SHA-256
is `400905b4ff84551b6afcfea82ff8ec76a69fea9b6f20ec92bcba8615eddc80ff`. Gzip SHA-256
`01d661780002ea9e46efbfda57bb2df95199d9421b2f4a07f56620180361fa81`. Scripted JSON SHA-256
`6be797f71b0e704a827b36cbb65ff47f4b70dad476efe1be4c0b780555d4e78f`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1538-three-exits --refresh-arenas`.

Previous checkpoint `1531-types-70-rules-12` is `1531-types-70` under `last-exit-0.12-physics` (review 1305: the larger
container bodies need their own rules identity, 26). The arenas are carried forward with equal contents, the 20
scripted captures differ only in the version strings, and the bot matches run the same 6,463 and 4,612 ticks. The
arenas' serialized SHA-256 is `15e762b9534157c3e1d8a4a0e181e9374eaee9374cc1d8c2b9c1595b240e950e`. Gzip SHA-256
`4cec31becc09a636b669231000aec74cd77a0fa9e6992eb3f44a9546ed78bd46`. Scripted JSON SHA-256
`fd572808a28c92f52ab34a079a836ac5d4588721fb89dd1fc487b6394daee83d`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1531-types-70-rules-12`.

Previous checkpoint `1531-types-70` captured #1531's builders' PR under `last-exit-0.11-physics` and `content-15`,
with refreshed stored arenas (`types-70`, `chain-live-4`): `LOOT_DENSITY` 2, a naked ammo site in every builder with
a naked supply site, and container bodies larger than any item they spill (gun case 52×38, ammo canister 36×32,
starred case 64×44). The arenas were refreshed because the stored ones placed container sites against the old,
smaller bodies. `scriptedTrace` is unchanged; on the new seed 4217 arena it completed with every label's own
assertion holding (each label but `dropped-settled`, which follows the asserted drop, asserts its scene). In the bot
matches, seed 9 ran 6,463 ticks (3 escaped, 5 eliminated) and seed 4217 ran 4,612 ticks (1 escaped, 7 eliminated).
The arenas' serialized SHA-256 is `cf5bd40c5e7c0977de7023e598e5b3a5235fee2c88e9ed900a33836c404bfc56`. Gzip SHA-256
`4d14886cdd7d811c3ceded4f80b787a1c1b458bdc37e7ac04333ac14ef1beecd`. Scripted JSON SHA-256
`bc21d696c783f3c5991a6daf9d08426cac28bc62a037dd762b3242065e110b11`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1531-types-70 --refresh-arenas`.

Previous checkpoint `1531-content-15` captured #1531's content PR under `last-exit-0.11-physics` and
`content-15`: stage 5's weapon models and tiers by default, medkit 1, shield 3 and battery 3 through `itemTiers`, and
container masses (1/8, 1/4 and 1/2 of an actor's) and ground damping (12). The arenas are carried forward unchanged
(their contents equal the previous checkpoint's), so only content and container physics move the traces. Floor drag
now scales each loose body's own damping; that commit alone (`20079f4d`) reproduced the previous checkpoint's scripted
and bot traces exactly before the content change. The scripted trace needed no change: its 20 captures differ from
the previous checkpoint's only in the frame's `version` and `physicsProfile` strings, so every label still holds. In the bot matches, seed 9 ran 5,190 ticks (1 escaped, 7 eliminated) and seed
4217 ran 3,729 ticks (3 escaped, 5 eliminated), so contestant bots still find and deliver batteries (B-02). The
arenas' serialized SHA-256 is `476beb26e0543e885bcca43e101e337962baeca13be83513e11dc35aaf1f60df`. Gzip SHA-256
`029be7b90e62435bcb78ba1725bea4e57f99cd1c88dadf490f44236227549c11`. Scripted JSON SHA-256
`85d53c7918b4f5693ecd810682a2069a69aef3d2279938bf3a1150e4f006972b`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1531-content-15`.

Previous checkpoint `1463-f64-tool-slot-ammo` captured the #1463 batch under `last-exit-0.10-physics`
and `content-14` with refreshed stored arenas (`types-69`, `chain-live-4`): `content-14`'s five-slot
dedicated tool layout (`#1462`), reloading and ammo sources in `depot` and `ruins` (`#1487`),
`#1468` slice 3 explicit containers and naked loot points, `#1487`'s `shotgun` rename and authored
catalogue draw order, `#1475`'s `rapier2d-f64` engine, `claims` gate-body timing
(`ClaimStage::bodies.sync_gate` before `Placement`), retired `SweptMap` and `CollisionMap`, `exact`
wire body poses (`WIRE_VERSION = 16`), and the `content-8`–`content-12` bot behaviours (temperament,
heard gunfire, and gladiator front-hunting). `scriptedTrace` was adjusted only for the five-slot
layout (`p.inventory` keeps four ordinary items plus an empty dedicated tool slot at index 4, and
`drop` drops `cell` from slot 3 instead of slot 4); all 20 scripted labels were re-checked by hand on
the refreshed seed 4217 arena. In the bot matches, seed 9 ran 3,326 ticks (3 contestants escaped,
exhausting extraction slots; `10` ammo pickups, `35` reloads started / `29` completed) and seed
4217 ran 4,335 ticks (2 escaped, 6 eliminated, `1` slot left; `9` ammo pickups, `16` reloads started
/ `15` completed). The arenas' serialized SHA-256 is
`59cf2d78c5bc076c4b6e99b2d3602aeda6ba88216db350b163901f582dd7fd63`. Gzip SHA-256
`b1c373669c8de4dbab96fe934157887809b4cc8879dd00cdc7015c6168b1367f`. Scripted JSON
SHA-256 `6f4fc68d4aeabaf04163b3f1180c2f44c22a9fee69e4f5681fe2d396e3720714`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1463-f64-tool-slot-ammo --refresh-arenas`.

Previous checkpoint `1476-opening-loot-asleep` captured #1476 under `last-exit-0.9-physics`.
Opening map loot entered asleep and live capacity rose to 2,048, letting
#1468 slice 3 validate its large maps ahead of #1463. The 20 scripted captures matched the preceding
fixture after normalizing the rules version. Both bot traces differed, and their match lengths (3,206 and 3,254 ticks) and
stored arenas matched the preceding capture. The arenas' serialized SHA-256 was
`be9ea312c4da5f9b390e49da96e9f724fc09f9fd9e5ebe8c99c764d9303a9ee5`. Gzip SHA-256
`55bf7f4d324e4c305d1f9b8c2429ee59a5a4189e53d0c584f849fabb03d88bbc`. Scripted JSON
SHA-256 `214cf3ecbe9477bc37d1d9067ee3e5ac14da9342a2533b159a0bcba6fe5544ba`.
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1476-opening-loot-asleep`.

Previous checkpoint `1344-core-frames` builds frames from the core's output
([27.3](../../docs/27.3-tick-adapters.md#frames-3d3), recording schema 26), under Corey's 2026-11-25 decision that
checks follow the architecture ([31.3](../../docs/31.3-content-batches-and-recaptures.md#the-frozen-fixture)). The simulation is unchanged:
each bot match runs the same ticks, and `tools/frame-continuity.mjs` showed the core's opening snapshot, every completed
tick and every hundredth whole snapshot byte-identical to `1283-3d.4d`. It also showed every frame and view equal once
keys are sorted and the dropped boundary fields are removed
([report](../../docs/reports/issue-1344/frame-continuity.md)). What moved is each frame player's field order, now fixed,
and four receive-boundary fields frames no longer carry (`receivedSeq`, `inputQueue`, `inputTick`, `inputMarginNext`).
Captured with `node tools/capture-physics-fixture.mjs --checkpoint=1344-core-frames`, which carries the arenas forward
and reproduced `1283-3d.4d` exactly with `--check` on its own commit (`08fb0e4d`). The arenas' serialized SHA-256 is
unchanged. Gzip SHA-256 `6008b447fee4b305c55b7ada8905643b8391d92b492a6e5f54652a7b9e19c705`. Scripted JSON SHA-256
`1a18b8ab321dd7b80078ba196b1fbb502efb17370fa42adabad1355d263137ac`.

Previous checkpoint `1283-3d.4d` adopts the tick in [27.3](../../docs/27.3-tick-adapters.md#the-cutover-3d4d)
(wire 13, schema 22, `last-exit-0.8-physics`, `content-7`). The arenas and portal graphs were carried
forward with serialized SHA-256 `be9ea312c4da5f9b390e49da96e9f724fc09f9fd9e5ebe8c99c764d9303a9ee5`.
Gzip SHA-256 `c86d6c1c01eda793bd8d9cc91019a110a375be50fd1615fcd6dac0feda3a9feb`.
Scripted JSON SHA-256 `2f115a0ad206a93f2575a99987fffb6dda4b5f1e242c6e00adcef930bb931096`.
The scripted scene seeds equipment, hit points and the last extraction slot before tick 0, then
uses queued commands and committed warps. It spends slot selection and drop on separate ticks,
observes the drop at its settled position, starts and cancels charging, and witnesses a hook that
attaches on impact. The extraction that spends the last slot also finishes the match. These
expectations follow the cutover's intake, resolve and apply rules. Frame digests include the new
body lifetimes and omit the old private world, RNG and scatter serial from the recording frames.

Previous projection checkpoint `35a49a18` (#1131 stage 3, wire 6 / schema 20).
Gzip SHA-256 `405786de88d4fbfbd84366118171730c4c895d8dadc02dfd736df0caca2756eb`; scripted JSON SHA-256
`0597778064b7760a114b18d3b2c4fb2dae021853a0ed0f639f88d101b378b8ee`. It is the decided schema closure of
[24.3](../../docs/24.3-wire-data-model.md) (proposals 3, 6 and 8, with Corey's decision on the rest of 8 in
[17.4](../../docs/17.4-live-service.md) #17): projections lose the match constants, `directed`, null "none"
values, unread item and reload identity fields, own `attackCd` and body `omega` and `sleeping`. Snapshots, gameplay and `last-exit-0.8-physics` are
unchanged. `tools/closure-continuity.mjs` proved it: every snapshot, and every view with the closure
applied, hashes the same in a pristine export of `0ada96f8` and at the checkpoint, over both bot matches
and the scripted trace ([report](../../docs/reports/issue-1131/closure-continuity.json)). The arenas were
carried forward; their serialized SHA-256 is unchanged.

Previously captured at `c151109588d26f4d106d933f4c5600c779868f75` (#1153, wire 4 / schema 20).
Gzip SHA-256 `06b7b0ae20d63683e95a4cd69eee1bb18bff1b5f3adc0789942316af9f319714`; scripted JSON SHA-256
`5b0a8f1099a97393821fa66ddacddb4c4592c2575a2247bba5220278b3fdca0a`. That was the intentional, reviewable Checkpoint 2
representation update accepted in [24.4](../../docs/24.4-relational-data-model.md),
after Checkpoint 1 (#1150 through #1152) passed the old fixture unchanged. Numeric public
identities, body-owned poses, self/observed records, dynamic-only gates, structured
events and the true private numeric item/scatter counters change stored values.
Gameplay, private PhysicsWorld state and `last-exit-0.8-physics` remain unchanged.
The before/after independent continuity proof and reproduction are in
[42.53](../../docs/42.53-relational-projections.md). Both original arenas and portal
graphs were carried forward; their serialized SHA-256 remains
`be9ea312c4da5f9b390e49da96e9f724fc09f9fd9e5ebe8c99c764d9303a9ee5`. No map was regenerated.

Previously captured at `c7fce14` (schema 18 batch #948/#949 retiring `Player.path`,
`navigation`/`replanning` selectors, `GameMap.{modules,nodes,routes,streets}`, and private
`physics.{profile,settings,world.pending}`), whose simulation, physics and map code the
capturing commit left unchanged. Gzip SHA-256
`c271f7f530f3c483e7fffce29b477cb315e22d0b12b38b840776a8db73b7b894`; the SHA-256 of
`JSON.stringify(scripted)` is `cdc30dc635496fa93b8ff151e6f87f7a04fdd5d85dcba765f5f23ba2633c12a2`.
(Previously captured at `69561ae` after #921, gzip SHA-256
`088ef3ca6f3e2b76b661f381d9813d658a24e714addbdcf14ba3551df6e03891`, scripted SHA-256
`86795393e104d9b57311ec1dd0543728ef5380d2a82392145b970d2776204e80`.)
The capture ran on freshly generated arenas; the tests, in other processes and from the
deserialized arenas, reproduce every digest, and each trace repeated within one process too.

Tests only read this fixture. Do not regenerate it to accommodate refactor changes: a
behaviour-preserving change reproduces it exactly. A recapture belongs to a decided rules, content,
recorded-state or wire change, is named for its new checkpoint, and costs the continuity of the
evidence, so it is a decision rather than a step. Such changes wait in the open "Physics recapture
batch" issue and land together with one recapture ([31.3](../../docs/31.3-content-batches-and-recaptures.md#the-frozen-fixture)). A physics rules version change is one: the fast
test fails on the stored `version` first. Because the fixture carries its own arenas, a change to
generation alone never moves the traces. The arenas themselves are regenerated with `traceArenas()`
only after a significant map batch, and that is a recapture too
([31.3, Content changes step 5](../../docs/31.3-content-batches-and-recaptures.md#content-changes-one-bump-per-batch)). To recapture, run `node tools/capture-physics-fixture.mjs --checkpoint=<name>`, which builds the object
above from the scenario module: `traceArenas()` (or the previous fixture's `arenas`, carried
forward unless the arenas themselves are meant to change), one `await botTrace(seed, arenas[seed])`
per exported seed, and `JSON.parse(JSON.stringify(await scriptedTrace(arenas[4217])))`, with
`version: PHYSICS_VERSION` and `content: CONTENT`; serialize, gzip and record the new digests
here. To audit, deserialize it in an isolated checkout of its checkpoint and compare.

For repeated capture work with the same arena seeds and dimensions, add
`--navigation-cache=<dir>` and keep that directory between runs. The capture
tool stores one versioned tile file per arena seed and dimensions and rebuilds
each missing tile or invalid file. This option also works with `--check`.
[42.90](../../docs/42.90-navigation-content-reuse.md) records its cost on real
map revisions.

## Pregenerated room arena (#849)

`room-arena-9.v8.gz` is seed 9's live map at 12 × 6 with the shipped content, and its portal graph,
as `v8.serialize({ map, graph })` gzipped (the graph holds typed arrays). Room and networking tests
play on it through `generatedMap(9)` (`tests/helpers/room-harness.js`) instead of building a map
(31, "Test arenas"). It is not a behaviour baseline: `tests/slow/room-arena.test.js` fails when it
is no longer seed 9's map, and the change that moved the map recaptures it with
`node tools/room-arena.mjs` (`--check` compares without writing).
Recaptured for `chain-live-18` / `content-26` (#2252). Two hut supplies become
tier-1 weapons and three stars become high-tier weapon cases. The stamp, items
and containers differ. The portal graph, coordinates and IDs match the prior capture.
Previously recaptured for `chain-live-17` / `content-24` (#2223, #2228): rooms' five map settings and starts for 15 contestants, so the whole map moved.
Previously recaptured for `types-78` / `chain-live-16` (#1743): only the map's light and the generator stamp differ. Previously recaptured for
`chain-live-15` (#1743), which dropped five `focalEdge` entries, and for the #2163 cut (`types-77`, `chain-live-14`, `content-23`): new
districts and builders, so the whole map moved. Before that, recaptured for #2211 (`chain-live-13`, `content-22`). The generator stamp changed
and the eight starter tools left the end of the item list. The first 210 items,
the rest of the map and the portal graph matched the previous capture exactly.
Previously recaptured for #2064 (`chain-live-12`, `content-22`). Only the generator stamp, the container key rename from `table` to `schedule` and seven explicit trunk label sets changed. Previously recaptured for #2037 (`content-22`), with the map and graph deeply equal to the capture for #1986 (`types-76`, `chain-live-11`, `content-21`). Previously recaptured for #1965 (`types-74`, `chain-live-10`, new district library and region builders). Previously recaptured for #1895 (`types-73`, rubble, ruins, sealed freight and 6-unit eaves). Previously recaptured for #1909 to drop `GameMap.appearance.relinquished` (map and graph otherwise byte-identical); previously for the combined cut of #1788, #1656 and #1671 (`content-20`, `types-72`, `chain-live-9`): the controlled checkpoint crossing, end-only checkpoint lanes, weak delegated-seam hints and region-placed explosive barrels. The lane-end tile variants change seed 9's placement, so its regions move: it no longer has a checkpoint, and its buildings go from 22 compound, 3 depot, 2 plant, 1 hut and 1 checkpoint to 41 compound, 23 depot and 1 plant. Seed 9's map goes from 3,305 obstacles to 3,570, 29 buildings to 65, 139 containers to 133 and 388 items to 390, and gains 32 explosive barrels in `physicsProps` (none before). Previously, regenerating for `content-19` (#1625) produced the same bytes; changed for #1809 (#1748), which adds `GameMap.appearance.relinquished` to render relinquished builder cells. The portal graph and all other map fields are unchanged. Previously recaptured for #1752 (`types-71`, `MACRO_VERSION = 5`, `common-primitives@8`, `common-set-pieces@8`, `district-set-pieces@7`, outside-refusal and MRV set-piece pre-assignment, derived `strong`/`weak` perimeter hints); previously for adopting builder-sited starter tools (`types-70`, `chain-live-9`, `content-19`: #1679 has arrival site the eight tools around the first contestant spawn, so the same eight items, ids unchanged, move from the assembler's arc to arrival's `starter-tool` sites and gain arrival's `nodeId`; every other item, the containers, the geometry and the portal graph are unchanged); previously for the starter pistols' retirement (`types-70`, `chain-live-8`, `content-19`: #1677 removes the pistol beside each contestant spawn, so seed 9's map loses its eight pistols, and three starter tools take arc points the pistols had held; containers and the portal graph are unchanged); previously for the starter tool playtest pickups (`types-70`, `chain-live-7`, `content-18`: the current default catalogue after #1602 removes the ordinary `shield` consumable; places one pickup for each enabled tool near contestant starts, including throwable spawn counts; the portal graph is unchanged); previously recaptured for #1602's shield removal (`types-70`, `chain-live-6`, `content-18`: removes the ordinary `shield` consumable from the default catalogue so placed loot no longer rolls it; the portal graph is unchanged); previously for #1590's adoption (`types-70`, `chain-live-6`, `content-18`: the default catalogue now has tools, so every starred case gains the `tool` label and placed loot rolls from the larger catalogue, including the 2- and 3-charge cells; the portal graph is unchanged); previously for #1558 step 7's adoption (`types-70`, `chain-live-6`, `content-17`: naked loot now rolls the bandage, a `consumable` and `health` item, and `chain-live-6` places it where `chain-live-5` left the site empty); previously for #1538's three exits (`types-70`, `chain-live-5`, `content-16`: departure places three single-slot exits); previously for #1531's builders' PR (`types-70`, `chain-live-4`, `content-15`: half the loot density, naked ammo in more builders and larger container footprints); previously for #1531's content PR (`types-69`, `content-15`: naked loot rolls from stage 5's tiered weapons and the new shield and battery tiers); previously for the #1463 batch (`types-69`, `chain-live-4`, `content-14`: #1487's `shotgun` rename, authored catalogue draw order, `ammo-canister` and naked ammo sites in `depot` and `ruins`, and reloading + #1462's dedicated tool slot); previously for #1468 slice 3 (`types-68`, `chain-live-3`: explicit loot containers and naked spawn points at 4× density replace per-cell loot and `LIVE_LOOT`; a significant map batch under 31, Content changes step 5); previously for #1126 (interim loot tuning in `map/live.ts`, `chain-live-2`: fewer generated loot sites plus loot under roofs, rarer cells, no keys and no starter cell); previously for #948/#949 (`c7fce14`, removing dead `GameMap.{modules,nodes,routes,streets}` fields); previously captured for #1021 (exact unit vectors for live starter-loot placement in `map/live.ts`, which moved seed 9's starter cell `item-3602` from `x: 35.99999999999999` to `36` with the shipped content), and earlier for the sparse-sides and lighting batch (#895, `types-67`) with the legacy content (#920 moved the tool to the shipped content, which gave the same map and graph, so the file was not recaptured then).

## Focused compound siting input (#340)

`compound-340-brief.json.gz` is a separate diagnostic input, not a behavior
baseline. Its source is the `compound@336,342` brief from
`generate('issue330-before-36x18', {mode:'game', zoneWidth:36, zoneHeight:18})`
at `c8c87b1d9adbc045e4d51a6a88a9c6ef048a0451`, `types-25`.
The SHA-256 of `JSON.stringify(brief)` is
`6d7f8b80309cc8ad940de1d38239af72b5f88803b8c388a5eef7b09237265c2e`.
It preserves original cells, portals, internal guarantees, fill/clear context,
zones, seed and hints. #1468 removed the unused zone `lootChance` field from the stored
brief. The focused test reads this brief to avoid building the full map.
`node tools/compound-siting-audit.mjs --out=test-results/340-audit` regenerates
the source map independently and writes the exact input, emitted result, reason
trace and collision/access SVG. See [42](../../docs/42-performance-history.md)
for the conclusion and limitations. After the correction, the command's default
regeneration audits current ring output; supply `--brief=tests/fixtures/compound-340-brief.json.gz`
to inspect the original constrained input. The frozen fixture below is unchanged.

`compound-340-inward-brief.json.gz` captures the corrected same-seed region after
the 312 `military-quarter` compound slots adopt the existing inward variants.
It preserves the original ID, seed, ownership, portals, zones and hints; internal
guarantees deliberately change from 586 to zero, allowing 10,856 fill cells.
For #1468, the unused zone `lootChance` field was removed from this brief too.
Its serialized-brief SHA-256 is
`822e0ef5a3258cd37da71adfad03868065804a225d53b589676ccac30b63b1f6`.
The corrected resolved library fingerprint is `a79cd8c355545bfc`. A fresh full
generation is compared exactly to this witness by
`node tools/compound-siting-solution-audit.mjs --out=test-results/340-solution`.
This second input represents
a deliberate authored-content correction under the same `types-25` builders,
macro version 3 and library format version 3. See [53](../../docs/53-map-artifacts-and-tools.md)
for the final committed input/baseline provenance.

## Inherited nonfill strip input (#330, stored for #230)

#1468 stripped the unused zone `lootChance` field from this saved input.

`compound-330-strip-brief.json.gz` is the `compound@252,36` brief from
`generate('issue330-before-12x6', { mode: 'game', zoneWidth: 12, zoneHeight: 6 })`
(`map/chain.ts`), captured at `872d772`, before #230 raised the charger quota to three and moved
that map's layout. The SHA-256 of `JSON.stringify(brief)` is
`b993378f8e2aefbf41ff09298ed5367d596a46f0dc05b467d4446c3466fe2a65`. The focused test in
`tests/micro-compound-delegation.test.js` reads it, so the measured compound stays measured whatever
later content does to the generated map.

## Retired: the legacy mover's baseline (#920)

`behavior-seat-1.json.gz` froze the legacy mover (`content-1` under `last-exit-0.7`) and, in its
`generated` hashes, the legacy street generator. #920 retired that engine and its content, and the
fixture with them; `behavior-physics-1` above replaced it. It remains in git history, last at
`03af19a`, with gzip SHA-256
`a4a6856b4bb082f92ee8ee64a6bdc5273fc2384ed28f0e38684460b6c242d488`. Its chain was `5dd7d61`
(captured at `0cd204e`) → `elements-1` (`9fe2d94`) → the stored-arenas split (`aa833a6`) →
hash-only cover update (`dede8fe`) → `netcode-1` (`95b7f1b`) → `nav-1` (`fa6c143`) → `seat-1`
(#792). Its idea carries over: a fixture stores the arenas its traces ran in, so the traces move
only when the simulation does. To audit it, run that checkout's `tests/characterization-scenarios.js`.

## Compound yard review input (#647 / #657)

#1468 stripped the unused zone `lootChance` field from this saved input.

`compound-647-review-brief.json.gz` is the input for
`compound@180,294` from `issue330-before-36x18` in
`docs/reports/issue-647/compound-cords.json.gz` (content source
`3d4106fff2ed12240b9741f3d7fc46343079f269`). Extracted during review 498 to pin
an irregular production yard: the original `compound-yard-2` transferred 180
cells; the first PR's extent-relative `compound-yard-3` selected none. The
review regression requires actual ownership transfer, preserved ring/court,
actual gate access and final owner/whole geometry, rather than counting offers.
This is an input fixture, not a replacement characterization baseline.
Gzip bytes use mtime 0; SHA-256
`05f8350a6b33bdca115dac711314ad941f41b118e1d1de6a0f9ebd5398e3c27b`.


## Route-start enumeration inputs (#722)

`route-start-cases.json` contains 129 inputs captured at the #716 prototype
checkpoint `b051565`: the first portal stand from each of 121 frozen direct
depot/market briefs, plus eight off-grid variants (offsets -0.33 and +0.27
cell sizes on both axes for the first four inputs). The frozen corpus SHA-256
is `b90b15079f1396798217462c7782a08a6d15f527838f5e8dd4f52f2d970ce9bb`.
The fixture was moved byte-identically from the #722 report; file SHA-256 is
`0b984291f9eb3ab9e543b7076f370d1c43f6569c2ec7c90b6bce1e5894171d46`.
The direct helper test and enumeration-only benchmark share these inputs;
the test compares against an independent whole-grid reference. This is an
input fixture, not the frozen gameplay characterization baseline. Measurement
scope and the pinned historical runner are documented in
[the report](../../docs/reports/issue-722/README.md).

## Saved park briefs (#688, #922)

#1468 stripped the unused zone `lootChance` field from this saved input.

`park-pocket-briefs.json.gz` holds the two park briefs `tests/micro-park-pocket.test.js` builds:
`park@372,150` from `docs/reports/issue-688/size-24-1.json.gz` and `park@144,36` from
`size-12-1.json.gz`, with the latter's saved (empty) elements. Those saved maps embed a library
under the retired either-side rules, which the reader now refuses (#922), so the briefs were read
with `d127833`'s reader and stored as builder inputs; they stay valid when macro moves on. Gzip
uses mtime 0; SHA-256 `ff37237c609c85a6d52a9da681c8774b22ff3177f99e6170aff17b20dee62a1e`.

## Depot routing witnesses

`micro-depot-routing.json` stores builder inputs for `tests/micro-depot-routing.test.js`.
#1468 stripped the unused zone `lootChance` field from these saved inputs.

## Larger-size briefs (#821)

`large-briefs.json.gz` holds the briefs only the larger authored sizes hand a builder, for
`tests/slow/micro-large-briefs.test.js`. `node tools/large-briefs.mjs` writes it, running macro
alone (no builds): for each region type and each axis (portal count, owned cells), the largest
brief over seeds `size-24-1` to `-5` and `size-36-1` to `-5` of the game-mode 24 × 12 and 36 × 18
libraries is kept when it exceeds the largest that type gets in the full sweep's `sweep-1` to
`sweep-120` game maps; a brief that wins both is kept once. Each entry records its seed and both
values. The #2163 cut (`types-77`) yields 20 briefs over 12 types, up to 51 portals and 7,956 cells (both Compound).
Gzip SHA-256 `7bf7da94f3370d4c1809005f2b324942f57fa5010d169378366690b02f64a9b5`.
Previously, #1965 (`types-74`) yielded 15 briefs over 12 types, up to 69 portals (Junkyard)
and 11,232 cells (Compound). The two Junkyard cases run in `micro-large-briefs-junkyard.test.js`.
Gzip SHA-256 `4a45cb5bd08c6644f6ea3db7c7ac2f6838caa386e0362f859e46ea8403316ef9`.
Previously recaptured for the #1656 batch (`types-72`): the bundled libraries' end-only checkpoint
lanes move the larger sizes' briefs. 13 briefs over 12 types, up to 53 portals (`rubble`) and 11,232
cells (`compound`). Gzip uses mtime 0; SHA-256
`c1db339ec0843854b88dab0b77500e12599a96a6e22b297c50a3729a739efe8c`. Before that, at `f1a6b51` for #1752 (`types-71`, `MACRO_VERSION = 5`, derived `strong`/`weak` hints and outside-refusal / MRV placement):
13 briefs over 12 types, up to 59 portals (`rubble`) and 13,608 cells (`market`), SHA-256 `31c09a341719e77ba8b3ae6b7836547bb0e47301a80f8fc3ace0f408e73029f3`. Park's
brief was checked in `tests/slow/micro-large-briefs-park.test.js`. The previous captures: for #1468 slice 3 (`types-68`), whose zones no longer carry a loot chance,
14 briefs over 12 types, up to 46 portals (rubble) and 12,384 cells (compound), SHA-256 `0e05c61db989f156e069cdc24516da81a12f35251262ce86a8b5b65a5c32b904`; `84d2553`
for the sparse-sides libraries (#851, #895, `common-primitives@7`), the same selection; `f8c7633`
for placement's reachability lookahead (#857), 13 briefs over 12 types, up to 88 portals (market)
and 11,484 cells (market); `e5058c8` for the matched libraries (#849, `common-primitives@6`, with the placement stall limit),
13 briefs over 12 types, up to 87 portals (park); `cbf302d` for `common-primitives@5`, 15 briefs
over 13 types.

These are builder inputs, so they stay valid when macro moves on. Recapture them in the content
change that moves the larger sizes' briefs, so they keep standing for what those sizes produce;
a builder change never recaptures them. The sweep's `macro-*` entries pin seeds `size-24-1`,
`-2` and `size-36-1`, `-2`, the first two of the five the tool reads, so a moved `briefs` hash
there is the usual sign; it is not a witness for seeds 3 to 5. `node tools/large-briefs.mjs
--check` is: it reselects from all ten and exits 1 when the stored briefs differ (about 90 s).
Run it in any content change that moves macro.

## Slow-tier macro pin

The slow tier pins all seven macro hashes of `size-36-3` in
`tests/slow/map-macro-sizes.test.js` (#2119, 31.1.1). The full sweep keeps `size-36-1`
and `size-36-2`. When an approved change moves macro, run
`node --test --test-name-pattern=size-36-3 tests/slow/map-macro-sizes.test.js`.
Review any changed views in the assertion diff and update `size36Third` with the
actual hashes in the same recapture. Verify all four seeds and the 60 s file budget
with `npm run brief -- test:times tests/slow/map-macro-sizes.test.js`.

## Authored checkpoint references (#1683)

`authored-checkpoint-neck.json` and `authored-checkpoint-hole.json` are two contrasting editable
`authored-region-2` references, each with one fill (`Fill 1`, migrated from version 1 in #1733), for the `checkpoint` region type (`24 × 18`, `cellSize: 40`,
`bodyProfile: "cell"`), authored for the example-driven builder prototype (#1670, #1683):

- `authored-checkpoint-neck.json` — two-portal `neck` brief (`hunter-west`, `hunter-east`) with
  a see-through `window` fence crossing the central throat, a single 3-cell controlled gate, a
  `4 × 4` `house` guard post watching down the throat, approach `cover-piece` obstacles, and two
  staggered `ruin-wall` gate baffles screening straight horizontal fire across the gate.
- `authored-checkpoint-hole.json` — three-portal `hole` brief (`hunter-west`, `hunter-east`,
  `contestant-north`) anchoring a `wall-run` seal above the interior hole, a `window` fence with
  one 3-cell gate below it, a `4 × 4` `house` guard post overlooking the east gate lane, approach
  `cover-piece` obstacles, and an angled `ruin-wall` gate deflector.

`tests/micro-authored-reference.test.js` and `tests/micro-lab.browser.mjs` verify schema validity,
`validatePortalReach`, sealed-gate no-bypass checks, contestant and hunter walkability, and lossless
export/reimport in the Region Editor at `/dev/micro/editor`.

## Authored depot fenced lot (#1697)

`authored-depot-fenced-lot.json` is the proof region for the authoring contract (#1697, #1695 E3).
It is a `depot` brief (`24 × 18`, `cellSize: 40`, `bodyProfile: "cell"`) whose one fill holds:
- a closed `ruin-wall` fence run. It has a `gate` gap on the south side, a `broken` breach on the
  east side, a `broken` stretch of surface damage on the north side and a `post` at its start, with
  `oxidizedMetal`, `weathered` and `depot` appearance names;
- a shed, `storage-shed`: a 3 × 3 `house` placeable inside the north fence, with its door to the
  yard on the south. It was a `container` polygon whose `doorway` piece drew an opening that didn't
  open, and #1800 made it a building with a door (20.8);
- one `supply` loot site in the yard.

`tests/micro-authored-run.test.js` checks the following:
- the fixture is in its saved form, with no compile warnings;
- `validatePortalReach` passes;
- contestants and hunters reach the loot through the gate alone and through the breach alone, but
  not with both sealed.

`tests/micro-lab.browser.mjs` checks lossless import, export and reimport in the Region Editor, and
the stand-in counts. It is hand-authored, so edit it in the Region Editor and save it again; it
never regenerates.
