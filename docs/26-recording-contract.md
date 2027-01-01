# 26. Recording contract

| Child | Load for |
| --- | --- |
| [26.1](26.1-schema-history.md) | The per-schema change records, newest first: what each schema added, its reader floor, and the adapter and wire versions it moved. Also the field-level definitions of the recorded commands, planner versions, tick-stamped input and cell-masked maps |

Recording failure must never reach gameplay. Inline and threaded matches run the authoritative
core tick and use the same archive contract below. Default content is `content-27` ([station lamps, turret motion and hunter tuning](26.1-schema-history.md#schema-57-station-lamps-turret-motion-and-hunter-tuning-2261)) over `content-26` ([wall escape, loot, drafts and webs](26.1-schema-history.md#schema-56-search-loot-drafts-and-spider-silk)) over `content-25` (#2248, [directional cameras, triggered jets, turret lead and freeze](26.1-schema-history.md#schema-55-traps-and-freeze-2248)) over `content-24` (#2223 and #2228, adopting `content-gladiators-1`'s kits and `content-mine-fuse-1`'s mine fuse with no format change beyond the [schemas](26.1-schema-history.md) those sets already record) over `content-23` (#2215, adopting `content-bleed-3`'s longer bleed with no format change) over `content-22` (#2037, derived gladiator routing clearance with the same setup format) over `content-21` (#1986, adopting `content-common-tier-1` tier-zero membership with no format change) over `content-20` (#1788, adopting `content-manual-tool-pickup-1`'s `manualToolPickup` and `content-explosive-barrel-1`'s `explosiveBarrel` table over `content-19`, with no format change) over `content-19` (#1625, adopting the existing content experiments for size-based match/hazard timing, 15% bleed with a 2 HP floor, manual firearm pickup, automatic reload, death blood and gladiator blood investigation; #1741 adds opt-in `content-manual-tool-pickup-1` with `manualToolPickup` in setup tuning, bumping the adapter to 96 without changing stored frames or live wire) over `content-18` (#1590, adopting `content-tools-5`'s stage 8 tools; #1602 removed the ordinary `shield` consumable, bumping the adapter to 86, the wire to 29 and the schema to 43; #1614 adds `reloadsCompleted` to inventory state and player records, bumping the adapter to 87, the wire to 30 and the schema to 44; #1566 records the match's effective content in the replay setup, bumping the schema to 45; #1615 adds opt-in `content-auto-reload-1` with `autoReload` in setup tuning, bumping the adapter to 88 without changing stored frames or live wire) over `content-17` (#1558 step 7, adopting `content-bleed-1`'s bleed, blood, bandage, channelled kit and burn; a content switch that moves no setup, state or frame shape, so the adapter stays 79, the wire 22 and the schema 36) over `content-16` (#1538, the channel and the exit list) over `content-15` (#1531, adopting `content-weapons-1`'s weapon tiers and new medkit, shield and battery tiers over `content-14`) under
`last-exit-0.12-physics` ([below](#physics-rules-version-921)); the legacy mover's rules were `last-exit-0.7`.
#920 retired that engine and contents 1 to 5, and #953 raised `MIN_SCHEMA` to **10** so
archives recorded before schema 10 (pre-chain-map diamond arenas, `last-exit-0.7`, and
experimental P1/P2 schemas 8–9 without required physics presentation) are refused with the
existing `"no longer reads"` message while remaining downloadable. The room writes schema **57**
and `minSchema` 57 (`minimumReaderForMatch`, `SCHEMA` in `shared/recording.ts`). This build still reads every schema from 10. Optional appearance
descriptors on map buildings and obstacles (#584) are presentation-only and require no recording schema bump.
Storage-only changes must preserve frozen gameplay fixtures.

## Schema change records

Each schema's change record is in [26.1](26.1-schema-history.md), newest first. Where a record also defines a field's current meaning, one sentence of the rule is quoted here with its link.

- [Schema 57, station lamps, turret motion and hunter tuning (#2261)](26.1-schema-history.md#schema-57-station-lamps-turret-motion-and-hunter-tuning-2261)
- [Schema 56, search loot, drafts and spider silk](26.1-schema-history.md#schema-56-search-loot-drafts-and-spider-silk)
- [Schema 55, traps and freeze (#2248)](26.1-schema-history.md#schema-55-traps-and-freeze-2248)
- [Schema 54: the mine fuse (#2228)](26.1-schema-history.md#schema-54-the-mine-fuse-2228)
- [Schema 53: the smooth tier field (#2228)](26.1-schema-history.md#schema-53-the-smooth-tier-field-2228)
- [Schema 52: gladiator overhaul (#2223)](26.1-schema-history.md#schema-52-gladiator-overhaul-2223)
- [Schema 51: loot schedules (#2064)](26.1-schema-history.md#schema-51-loot-schedules-2064)
- <a id="schema-50-content-states-its-reaches-1982"></a>`setup.content` states its interaction `reaches`, with a `centre` or `edge` basis, and its `respawn` rules; an older archive replays with the centre values every match ran under. ([Schema 50: content states its reaches (#1982)](26.1-schema-history.md#schema-50-content-states-its-reaches-1982))
- [Schema 49: searchable static trunks (#1978)](26.1-schema-history.md#schema-49-searchable-static-trunks-1978)
- <a id="schema-48-role-geometry-states-the-body-1982"></a>`setup.content`'s actor geometry states each role's head and body, and keeps the sizes that predate one size per role in `legacy`; a schema 45 to 47 archive's geometry is translated on replay. ([Schema 48: role geometry states the body (#1982)](26.1-schema-history.md#schema-48-role-geometry-states-the-body-1982))
- [Schema 47: explosive barrels (#1739)](26.1-schema-history.md#schema-47-explosive-barrel-props-and-live-prop-owner-fields-1739)
- <a id="schema-46-loot-container-turns-1798"></a>[Schema 46: loot container turns (#1798)](26.1-schema-history.md#schema-46-loot-container-turns-1798)
- <a id="schema-45-effective-content-in-the-replay-setup-1566"></a>`setup.content` records the match's own content: every value of the `MatchContent` it was pinned to, as the match ran under it. ([Schema 45: effective content in the replay setup (#1566)](26.1-schema-history.md#schema-45-effective-content-in-the-replay-setup-1566))
- <a id="schema-44-cumulative-reload-completion-counter-1614"></a>[Schema 44: cumulative reload completion counter (#1614)](26.1-schema-history.md#schema-44-cumulative-reload-completion-counter-1614)
- <a id="schema-43-ordinary-shield-consumable-removed-1602"></a>[Schema 43: ordinary shield consumable removed (#1602)](26.1-schema-history.md#schema-43-ordinary-shield-consumable-removed-1602)
- <a id="schema-42-experimental-stackable-throwables-1588"></a>[Schema 42: experimental stackable throwables (#1588)](26.1-schema-history.md#schema-42-experimental-stackable-throwables-1588)
- <a id="schema-41-experimental-contestant-dash-1587"></a>[Schema 41: experimental contestant dash (#1587)](26.1-schema-history.md#schema-41-experimental-contestant-dash-1587)
- <a id="schema-40-experimental-contestant-stun-pulse-1586"></a>[Schema 40: experimental contestant stun pulse (#1586)](26.1-schema-history.md#schema-40-experimental-contestant-stun-pulse-1586)
- <a id="schema-39-experimental-shield-projector-and-battery-capacities-1585"></a>[Schema 39: experimental shield projector and battery capacities (#1585)](26.1-schema-history.md#schema-39-experimental-shield-projector-and-battery-capacities-1585)
- <a id="schema-38-experimental-contestant-grappling-hook-1582"></a>[Schema 38: experimental contestant grappling hook (#1582)](26.1-schema-history.md#schema-38-experimental-contestant-grappling-hook-1582)
- <a id="schema-37-cumulative-bleed-drain-and-hit-damage-in-core-state-and-stored-frames-1572"></a>[Schema 37: cumulative bleed drain and hit damage in core state and stored frames (#1572)](26.1-schema-history.md#schema-37-cumulative-bleed-drain-and-hit-damage-in-core-state-and-stored-frames-1572)
- <a id="schema-36-the-bleed-drain-and-bloods-radius-1570"></a>[Schema 36: the bleed drain and blood's radius (#1570)](26.1-schema-history.md#schema-36-the-bleed-drain-and-bloods-radius-1570)
- <a id="schema-35-burnt-max-health-in-core-state-and-stored-frames-1558-step-5"></a>[Schema 35: burnt max health in core state and stored frames (#1558 step 5)](26.1-schema-history.md#schema-35-burnt-max-health-in-core-state-and-stored-frames-1558-step-5)
- <a id="schema-34-blood-in-core-state-and-stored-frames-1558-step-4"></a>[Schema 34: blood in core state and stored frames (#1558 step 4)](26.1-schema-history.md#schema-34-blood-in-core-state-and-stored-frames-1558-step-4)
- <a id="schema-33-pending-bleed-and-the-kit-channel-in-stored-frames-1558"></a>[Schema 33: pending bleed and the kit channel in stored frames (#1558)](26.1-schema-history.md#schema-33-pending-bleed-and-the-kit-channel-in-stored-frames-1558)
- <a id="schema-32-bleed-bandage-and-the-kit-channel-in-core-state-1558"></a>[Schema 32: bleed, bandage and the kit channel in core state (#1558)](26.1-schema-history.md#schema-32-bleed-bandage-and-the-kit-channel-in-core-state-1558)
- <a id="schema-31-per-exit-slots-and-channels-in-stored-frames-1538"></a>[Schema 31: per-exit slots and channels in stored frames (#1538)](26.1-schema-history.md#schema-31-per-exit-slots-and-channels-in-stored-frames-1538)
- <a id="schema-30-channels-and-the-exit-list-1538"></a>[Schema 30: channels and the exit list (#1538)](26.1-schema-history.md#schema-30-channels-and-the-exit-list-1538)
- <a id="schema-29-smg-weapon-model-1522"></a>[Schema 29: SMG weapon model (#1522)](26.1-schema-history.md#schema-29-smg-weapon-model-1522)
- <a id="schema-27-loot-containers-1468"></a>[Schema 27: loot containers (#1468)](26.1-schema-history.md#schema-27-loot-containers-1468)
- <a id="schema-26-frames-from-the-cores-output-1344"></a>[Schema 26: frames from the core's output (#1344)](26.1-schema-history.md#schema-26-frames-from-the-cores-output-1344)
- <a id="schema-24-authored-loot-for-replay-setup-1284"></a>[Schema 24: authored loot for replay setup (#1284)](26.1-schema-history.md#schema-24-authored-loot-for-replay-setup-1284)
- <a id="schema-23-bot-command-checkability-1321"></a>A change to what first-class bots command takes a new `BOT_PLANNER_VERSION` (`server/match.js`). ([Schema 23: bot command checkability (#1321)](26.1-schema-history.md#schema-23-bot-command-checkability-1321))
- <a id="schema-22-the-inbound-queue-as-commands-1283"></a>First-class bots' commands are not recorded (Corey, 2026-11-23). ([Schema 22: the inbound queue as commands (#1283)](26.1-schema-history.md#schema-22-the-inbound-queue-as-commands-1283))
- <a id="schema-21-observations-as-commands-1283"></a>[Schema 21: observations as commands (#1283)](26.1-schema-history.md#schema-21-observations-as-commands-1283)
- <a id="schema-20-relational-presentation-1153"></a>[Schema 20: relational presentation (#1153)](26.1-schema-history.md#schema-20-relational-presentation-1153)
- <a id="schema-19-tick-stamped-input-1096"></a>Schema 19 records the tick each client input is for. ([Schema 19: tick-stamped input (#1096)](26.1-schema-history.md#schema-19-tick-stamped-input-1096))
- <a id="schema-16-contestant-roster-place-792"></a>[Schema 16: contestant roster place (#792)](26.1-schema-history.md#schema-16-contestant-roster-place-792)
- <a id="schema-15-transit-route-selection-692"></a>[Schema 15: transit route selection (#692)](26.1-schema-history.md#schema-15-transit-route-selection-692)
- <a id="schema-14-experimental-hook-446"></a>[Schema 14: experimental hook (#446)](26.1-schema-history.md#schema-14-experimental-hook-446)
- <a id="cell-masked-maps-schema-4"></a>`GameMap.playableArea` records the owned cells as sorted row runs, including holes, at a stated `cellSize`. ([Cell-masked maps (schema 4)](26.1-schema-history.md#cell-masked-maps-schema-4))

## Schema 25: planner portal graph for replay setup (#1284)

`setup.portalGraph` records the portal graph in the validated primary runtime navigation package
supplied to the live planner. A graph is `{ encoding: 'flat-graph-1', sections }`, with five
Base64 strings holding the little-endian sections in flat package order: float64 geometry,
uint32 dimensions and rows, int32 cell owners, uint32 ordered adjacency, and float64 stands.
See the [flat writer](../shared/navigation/runtime-map-write.ts) for the section layout.
Both versions of the runtime package use the same graph sections. The graph is detached from WASM
memory and keeps the exact coordinate bits, indices and ordering. Free-space layers are outside
the archived graph.

`null` says the match ran without a graph. An absent field means the archive did not capture that
input, including schema 24 archives with `setup.items`. Stored-frame playback ignores the setup
object and still uses reader floor 20.

For start-state reconstruction (#1284), `server/replay-start.js` requires a decoded archive from
`CORE_FRAMES_SCHEMA` through `TICK_RECORDING_SCHEMA` (26 through 57), with matching rules,
tick rate and planner version. Maps with containers require schema 51 or later for reconstruction.
Before schema 45 it looks up the shipped content by ID. From 45
it reads the recorded setup content and checks its ID against the header. It builds the match with the
recorded map and seed, substitutes the authored items, rebuilds free-space layers and uploads the
archived graph sections through the core's runtime navigation validator. It applies the ordered seat
commands before the opening `start` and restores the view lag and input lead from the tick-zero
players. It then starts the match and compares its opening frame with the stored frame in the
archive's JSON representation. Before #1493 a name cut to its length could end in half a surrogate pair, where a match now
holds U+FFFD. No schema marks the change, so reconstruction translates a stored opening name when it is exactly the cut of
the name that player joined with. Any other name difference is an opening mismatch.
Reconstruction translates the retired idle stance in a pre-55 opening
([26.1](26.1-schema-history.md#schema-55-traps-and-freeze-2248)). Missing inputs,
unsupported versions and opening mismatches are reported by reconstruction.
The caller owns the returned match and disposes it.

`verifyBotCommands` (`server/replay-verify.js`) resimulates from that start and checks every committed tick's
`botCommandDigest`. For each frame it applies the room's roster commands as the live room did between ticks: a `join`
binds a bot's seat to the new player's label, and the rank of that label is computed just after binding, as the live
join's observation carries it. A `resume` or `leave` hands the seat over. It then converts the frame's spent `command` and
`observation` rows back to the core's inbound rows in recorded order (`inboundOfRecorded` in
`shared/simulation/tick-record.ts`), submits them for that tick and steps the match. The core regenerates its carry and the
first-class bots' commands. The recorded inbound queue, including the `carried` rows, is a witness: the regenerated queue must
equal it before the digest of the regenerated bot rows is compared. Verification reports the number of ticks checked. It refuses
an archive the start reconstruction refuses, a header that records missing frames, a committed tick that does not follow the
previous one or lacks a digest, and the first tick whose queue or digest differs. A last frame at the last tick without a digest
(finish or abandonment) ends the check. Verification is a server tool. Playback still reads stored frames only.

The room-tick test covers matching digests, the first mismatch and each refusal. Whether the replay gives a rejoined
seat's bot its live label is witnessed by hand, outside the test tiers and CI (Corey, 2026-11-25):
`node tools/bot-label-witness.mjs` plays a room where late joins change seats' bot temperaments. It then requires the
recording to verify as recorded and to fail when replayed with `verifyBotCommands(archive, { labels: false })`, which
drops the relabels' ranks. The script's header says when to run it and what it found when it was introduced.


## Physics rules version (#921)

Every match built by `createGame` records the current physics rules version,
`last-exit-0.12-physics`, and requires `actorPhysics`, `itemInstances`, `worldPhysics`,
`hook`, `kits.hook` and `dynamicNavigation: true` (#976); legacy-mover matches recorded
`last-exit-0.7`. Earlier schema 10+ recordings retain whichever physics features their content
selected, identified in the header's content ID. Recordings written before
#921 carry one of the stage strings `last-exit-0.8-physics-1`, `-2`, `-5`, `-6` or `-8`
(every shipped physics match from #523 to #921 carries `-8`). A reader treats each as
physics rules and needs nothing more: playback draws stored frames without a solver,
nothing dispatches on the rules string, and the change moves no schema or reader floor,
so old recordings play unchanged without migration. Their stage content IDs
(`content-physics-2` to `-8`) no longer resolve through `contentById`; display metadata
then comes from the header's embedded descriptor or the fallback in
[22.7](22.7-content-and-presentation.md#recording-compatibility), and the stage sets
are described in [42.12](archive/2026-11-27-pre-flip-evidence/42.12-physics-p2.md) to [42.19](archive/2026-11-27-pre-flip-evidence/42.19-physics-p8.md). The stage
identities in the history below are as recorded at the time.

For #1476, opening loose map loot and containers enter the solver asleep. The rules version advanced
from `last-exit-0.8-physics` to `last-exit-0.9-physics` because the new behavior can change a
resimulated trace.

For the #1463 batch, the rules version advances from `last-exit-0.9-physics` to `last-exit-0.10-physics`.
It combines #1475 (`rapier2d-f64`, retiring `SweptMap` and `CollisionMap`, and `ClaimStage::bodies.sync_gate`
moving gate-collider insertion before same-tick drops), #1487 (renaming `scattergun` to `shotgun` and ammo
families to `pistol`/`automatic`/`shotgun`, drawing loot in authored catalogue order, and enabling reloading
and ammo sources in `content-14`), and #1462 (activating the four-slot plus dedicated tool-slot layout by default).
At that cut, reconstruction required `last-exit-0.10-physics` and accepted schemas 26 through 28,
translating pre-28 legacy names. Stored-frame playback still reached schema 10. New recordings
wrote schema 28 and `minSchema = 28` (`AMMO_NAMES_SCHEMA`). The live wire moved to `WIRE_VERSION = 16`
for exact `f64` body poses and the renamed enum tables (`shotgun`, `pistol`/`automatic`/`shotgun`, `ammo-canister`).

For #1531, the rules version advances from `last-exit-0.10-physics` to `last-exit-0.11-physics`, because container
masses and ground damping are not pinned by content (`shared/simulation/containers.ts`), so they can change a resimulated
trace of an older content set. Floor drag now scales each loose body's own damping instead of a per-class profile from
the setup; every shipped body's own damping equals its old profile, so that change alone moves no trace. `content-15`
adopts stage 5's weapon tiers and replaces medkit, shield and battery tiers. Reconstruction required
`last-exit-0.11-physics`; schemas and the wire are unchanged.

#1531's builders' PR advances it again, to `last-exit-0.12-physics`: the container bodies grow (gun case 52×38, ammo
canister 36×32, starred case 64×44), and reconstruction builds a container from today's extents for its kind, so a
`last-exit-0.11-physics` archive with containers would fail its opening-frame comparison
(`server/replay-start.js`). The archived map keeps each container's kind and place, not its size, so the version is
what tells the two apart (review 1305). Reconstruction requires `last-exit-0.12-physics`; schemas and the wire are
unchanged.

Before #921, without a P2 character profile the explicit experimental factory pinned
`last-exit-0.8-physics-1`; normal matches
retain `last-exit-0.7`. Schema 8 adds optional `physics` on authoritative frames:
dynamic body IDs/generations, transforms, motor state, ropes and bounded pending
spawns/impulses/attachments. Static colliders come from the recorded map and are
not repeated each tick. This private gameplay state is stripped from every live
projection. It is not an exact backend checkpoint; production exact restore is
explicitly unsupported. Playback continues drawing stored states without a solver.
See [29.2](29.2-physics-state-networking.md); P3 owns physical rendering/projection
and any later format changes. P1 introduced no content ID change: shipped tuning stayed
`content-4` (which only changed bot planning, #473; `content-5` since, likewise), with P1 motor acceleration an experimental rules constant.

Schema 9 adds `actorGeometry` to the header display descriptor (optional on schema 10+
archives for backward compatibility, always emitted on new descriptors since #976),
optional map `motorSurfaces`, body speed limits and private per-frame physics discontinuity
markers. The markers identify placed or removed body generations; they are not exact
continuation checkpoints or a client prediction implementation. Old frame playback still needs no solver.
Minimum readers are unchanged because these are optional experimental diagnostics;
normal actor art/hit rules remain unchanged. P3 owns required physics presentation
and its eventual reader floor. See [14](14-match-rules.md) and [29.1](29.1-physics-design.md).

P3 (#440) records optional top-level `physicsProfile`, `bodies` and `tethers`.
Bodies carry closed shape descriptors, world-unit poses/velocities, radians,
sleep state, generation and optional placement boundaries. Actor art remains
independent of physical angle. Actor/item associations link existing art to the
body pose; an `item:<item id>` body associates only with an existing ground item.
Complete lists express removal, including constraint removal. Tethers contain
only their ID and two body IDs; geometry is read from those stored endpoints.
Playback uses these values without importing or initializing a solver, including
backward seeks, partial tails and held omitted ticks. It never reconstructs spring
motion. The private `physics` field remains diagnostic gameplay state, unused by
the renderer, and no exact engine checkpoint is required or sent live.

At schema 10, `minimumReaderForMatch` returned 10 (`MIN_SCHEMA`), independently of the rules-version string
(before #920/#954, a match boundary `hasPhysics` capability distinguished physics matches from legacy
matches). An older reader would omit props/tethers and misrepresent physical poses. Since #953 raised
`MIN_SCHEMA` to 10, archives below schema 10 are refused with `"no longer reads"` while
remaining downloadable.

How a reader labels a recording's weapons, kits and timers
follows [22.7](22.7-content-and-presentation.md#recording-compatibility)
([Presentation descriptor](#presentation-descriptor-schema-6) below).

## Versioning and compatibility

**Before pre-alpha, don't spend effort on backward compatibility.** Corey, 2026-12-03, on #1538: "As far as I'm
concerned we don't need to maintain compatibility with anything older yet. Probably not until we reach a pre-alpha
stage." He then clarified: "anything a user of the project can generate doesn't need to be compatible at all until we
get to pre-alpha. More consideration is need for things that can be generated that are saved as part of the test
infrastructure. The point being is we shouldn't put a lot of effort to maintain backward comaptibilty with moments in
time of our prototype."

- **What users generate:** recordings, saved maps, Map Lab and Physics Lab saves, and older content sets. Compatibility
  with them is optional: existing support may stay while it costs nothing, and may go when a change would have to
  maintain it. A rules change may replace a mechanic outright rather than keep the old path. Reconstruction and
  playback may refuse older schemas instead of translating them.
- **Saved test infrastructure:** the frozen fixture, the chain sweep baseline, stored maps and test arenas. These need
  more care. When a decided change moves one, regenerate or migrate it in that change, under 31's rules. Do not keep
  old code paths alive just to read it. The frozen fixture is the exception. Its recaptures batch, and a decided change
  may land before the cut with only the tests the stale fixture breaks skipped until then
  ([31.3](31.3-content-batches-and-recaptures.md#the-frozen-fixture), Corey 2026-12-05, #1602).
- The schema and version bumps below still mark each change, so a build can tell what it cannot read.

`shared/recording.ts` owns whether a build can play a recording, and both the writer and the reader
ask it. Before it, the only guard was the client probing `data.map.obstacles` — a data shape standing
in for a version, which happened to work and said nothing about anything else that might change.

A header carries two numbers beside `version`:

| Field | Means |
| --- | --- |
| `schema` | the format this recording was written in |
| `minSchema` | the oldest reader that can still make sense of it |

The pair is deliberate. An additive format change — a new optional field — raises `schema`
and leaves `minSchema` where it is, so clients written before the change keep playing recordings
written after it. Only a change that genuinely breaks older readers raises `minSchema`. A single
number cannot express that: every bump would lock out every older client whether it needed to or
not, and widening compatibility again would mean migrating the format a second time.

The reader's policy is deliberately the simplest one that works — a floor, `MIN_SCHEMA`, currently
**10** (#953), matching the schema-10 floor stamped by physics matches (`minimumReaderForMatch`).
Schema 10 (`P3`, #440) is the first format supporting required engine-free physics presentation
(`bodies`, `tethers`, `physicsProfile`, alongside cell-masked chain maps introduced at schema 4);
while both engines coexisted, non-physics matches could still write schema 10+ with an earlier
`minSchema`, so 10 is the chosen supported floor rather than a guarantee about every historical schema-10 header.
Archives recorded under schemas 0–9 (including schema-less recordings, pre-chain-map diamond arenas, and
`last-exit-0.7` legacy-mover matches) are refused as `'too-old'` while staying downloadable via `/api/replays/:id`. Policy
belongs to the reader; a recording only states facts about itself.

The schema history, with the sections that explain each step:

| Schema | Added | `minSchema` written |
| --- | --- | --- |
| 28 | Ammo families pistol, automatic and shotgun, the shotgun weapon ID and ammo-canister variant (#1487) | 28 |
| 27 | Loot container bodies and the map's containers (#1468) | unchanged |
| 26 | Frames built from the core's output: fixed player field order, no receive-boundary internals (#1344) | unchanged |
| 25 | Exact planner portal graph in `setup.portalGraph` (#1284) | unchanged |
| 24 | Authored loot in `setup.items` (#1284) | unchanged |
| 23 | Bot planner version and command digests (#1321) | unchanged |
| 22 | Spent inbound queue as recorded commands (#1283) | unchanged |
| 21 | `viewLag` and `inputLead` observation commands (#1283) | unchanged |
| 20 | Relational IDs and body owners, one physical pose, dynamic-only gates and structured localized events (#1153, 24.4) | 20 |
| 19 | Optional input `tick` stamp on recorded commands and buffered input, and player `inputMargin`, `inputMarginNext` and `inputLeadTicks` (#1096) | unchanged |
| 18 | Retired `Player.path`, `GameMap.{modules,nodes,routes,streets}`, and private `physics.{profile,settings,world.pending}` (#948, #949) | unchanged |
| 17 | Lines (NDJSON) with keyframes and delta frames, interval checkpoints and a stored-line digest (#901) | 17 |
| 16 | Optional contestant roster place `seat` in recorded player state (#792) | unchanged |
| 15 | Optional `transit` command, player `transit` state and `status: 'transit'` (#692) | unchanged |
| 14 | Optional private hook state and hook-flight presentation (#446) | unchanged |
| 13 | Optional L2 player reserves and reload, `ammo` ground items and `reload`/`dropAmmo` commands (#444) | unchanged |
| 12 | Optional P5 map `physicsProps`, floor `drag` and private body collision/damping state (#445) | unchanged |
| 11 | Optional L0 item identity/lineage/quality and private allocation counter (#442) | unchanged |
| 10 | Renderable physics bodies, lifecycle/placement and tether endpoints (#440) | 10 for experimental physics matches; ordinary floors unchanged |
| 9 | Optional experimental character geometry, floor motor regions and physics discontinuities (#439) | unchanged |
| none, then 1 | older recordings carry no `schema`; 1 introduced the pair | 0 |
| 2 | a sequence number on each recorded command, and the per-player input queue ([26.1](26.1-schema-history.md#schemas-2-3-and-7-and-content-2-to-content-5)) | 0 |
| 3 | `contentId` in the header ([26.1](26.1-schema-history.md#schemas-2-3-and-7-and-content-2-to-content-5)) | 0 |
| 4 | cell-masked maps ([Cell-masked maps](26.1-schema-history.md#cell-masked-maps-schema-4)) | 4 for a masked map, else 0 |
| 5 | the diagnostics trailer ([Diagnostic markers](#diagnostic-markers-schema-5)) | unchanged |
| 6 | an optional `presentation` display descriptor in the header ([Presentation descriptor](#presentation-descriptor-schema-6)) | unchanged |
| 7 | an optional `route` of world points in recorded player state, for bots planning over tiles ([26.1](26.1-schema-history.md#schemas-2-3-and-7-and-content-2-to-content-5)) | unchanged |
| 8 | optional private physics gameplay state in experimental authoritative frames; no solver blob | unchanged |

The early-schema and content-set records (schemas 2, 3 and 7; `content-2` to `content-5`) are in
[26.1](26.1-schema-history.md#schemas-2-3-and-7-and-content-2-to-content-5).

`version` is a separate axis and keeps its meaning: which simulation rules produced the recording.
The schema pair decides whether a file can be *read*; `version` says what its contents *mean*.
Recordings also embed their own map, so changing map generation never invalidates one. That is
also why map generation is not pinned the way weapons, kits and traps are: the embedded map is the
generator's output rather than its settings, and output is the stronger thing to keep. Reconstructing
an arena from pinned tuning could disagree with what was played; an embedded map cannot.

### Map object model cutover

**Future decision for [29.6](29.6-map-object-model.md), #2065.** Take one breaking cut when the new
kind names, local poses and relationships first replace the stored representation. This design changes
no versions today. Use the next available versions at adoption. A legacy `container` box can represent
a sedan, a shelf or freight. A rotated polygon can already include the turn also stored in its art.
Neither kind nor local geometry can be recovered reliably from those fields alone.

| Boundary | Decision at adoption |
| --- | --- |
| Match archive | Advance `SCHEMA`, write that same `minSchema` and raise `MIN_SCHEMA` to it. Record the full map with stable keys, local geometry, order and capability bindings. Rebuild from that map without rerunning generation. Document the cut in [26.1](26.1-schema-history.md). |
| Playback and reconstruction | Use the shared header check for viewer and server. Older readers reject new archives as too new. New readers reject pre-cut archives as too old, retaining raw download. Validate the new map before setup. Reject mixed forms, including legacy pose fields, rather than defaulting a missing angle or unknown kind. |
| Live map | Advance `WIRE_VERSION` for the required JSON map changes even if binary frame tags stay fixed. Check client skew and the public projection under [24](24-networking-privacy.md). Invalidate affected drawing caches under [29.4](29.4-drawing.md). |
| Saved generation and editing | Advance `CHAIN_WIRE_VERSION`, the region result format, authored reference and delegation snapshot versions together because each can embed changed parts. Refuse old saves with the found and supported versions and rebuild guidance. Version any other lab save embedding those parts at its own boundary. Keep independent macro, library and algorithm versions tied to changes in their own contracts ([53](53-map-artifacts-and-tools.md)). |
| Core setup and rules | Bump the core adapter when its encoded layout changes, including when supplying the trunk spill displacement. A rename or transform resolved before packing needs no adapter bump by itself. Keep rules and match content versions for equivalent play. Changes to reach, collisions, RNG, ordering or outcomes require a separate gameplay decision and rules review before adoption. |

Validate kinds on every persisted or live map before setup, including test fixtures and tool exports.
Reject undeclared kinds at that boundary. Reserve the `SOLID_TYPE` fallback in `shared/obstacle-types.ts`
for isolated in-memory probes such as a test's ad hoc `wall`. Helpers exercising map validation must
use declared kinds except when testing refusal.

Migrate checked-in authored sources by producer intent and regenerate derived test arenas, snapshots
and pins in the adopting change. Check round trips, explicit refusals and setup equivalence. Apply
[31.3](31.3-content-batches-and-recaptures.md) to the changed sweep output in a **post-freeze** map
batch with one `REGION_TYPES_VERSION` bump and the sweep recaptured last. Follow [53](53-map-artifacts-and-tools.md)
for live placement changes. Refresh significant-batch witnesses under 31.3.

Prove behaviour-preserving extraction on the frozen fixture before any format cut. If its embedded
arenas become unreadable, put that incompatibility in the next physics recapture batch with continuity
evidence. Until the cut, skip only checks the stale fixture breaks and record their restoration there
([31.3](31.3-content-batches-and-recaptures.md#the-frozen-fixture)). Generation drift alone leaves
the fixture intact. This work is outside Foundation Pass 3 and its closure batch.

## Format and integrity

Each room records a map header and offers every authoritative tick to a bounded gzip writer. Retained frames contain the match frame, spent commands and membership changes. The room omits private bot routes. A recording is advertised only after successful publication. Disk backpressure never pauses tick advancement: incoming frames exceeding the pending-data budget are omitted whole, and subsequent frames can be accepted after the writer drains.

A frame's meaning is always `JSON.stringify({ state, commands })`: the writer may build it from parts it
has kept (the ground items, 22.1 "Frames"), and a reader rebuilds exactly those bytes. Since schema 17
([below](#schema-17-lines-and-delta-frames-901)) the archive stores most frames as deltas, so the
publication metadata's `sha256` covers each *stored* frame line plus a newline, and the trailer's
checkpoints prove the rebuilt frames. Archives before schema 17 hashed each frame's full JSON the same way.

Only recordings with omissions carry `recording: { complete: false, droppedFrames, endTick }` in the
trailer and matching archive metadata. Missing ranges are derived from retained `state.tick` values,
avoiding an unbounded separate gap list. No surviving frames means publication fails. An omitted final
state must never be invented; `endTick` records the actual match endpoint, even if the last surviving
frame is earlier.

<a id="proposed-viewer-publication"></a>

### Proposed direction: viewer publication and archive split (#1098, #1074, #1123)

Status: proposed direction ([17.4](17.4-live-service.md) #16); nothing below is implemented yet. Corey approved `#1098`'s two-artifact split on [2026-11-16](/corey/astra_test/issues/1098#issuecomment-15347).

- **Separate sinks from a shared immutable frame source.** An authoritative tick (or sealed tick if `#1096` adopts delayed input sealing) feeds independent **recording** and **public viewer-publication** (`#1123`) sinks. Neither sink may depend on successful delivery or storage by the other: recording omissions or storage failures remain isolated from gameplay and viewer publication.
- **Archive split approved, access still open (`#1098`, `#1074`).** Recordings split into two artifacts: a **private evidence archive** (full authoritative state, commands, and diagnostic marks under owner/operator access and lifetime rules, `#1074`, `17.4` #3) and a **shareable viewer replay** projecting viewer-safe fields via the directed view (`rust/room/src/views.rs`), the closed wire schema (`rust/room/src/schema.rs`), and `publicMap` (`server/map-payload.js`). Even for viewer-safe streams or artifacts, disclosure rules do not settle public accessibility: audience access remains explicit (`17.4` #6, [24](24-networking-privacy.md#two-tier-spectators)). Who may open each artifact and how long it lives (`#1074`) remain open.
- **Format boundary.** `delta-1` (`shared/recording-format.ts`) is retained provisionally alongside shared projection rules and keyed-list delta primitives (`shared/keyed-list.ts`), keeping live-wire encoding (`#1093`/`#1094`) and recording contracts separate unless benchmarks justify merging. Forward-only progressive spectation over a bounded window stays independent of `#1102`'s arbitrary-seek on-demand archive rebuilding.
- **Room-thread cost.** Today the room crate keeps up to 62 frames for spectators (`remember()`), whose unchanged records are shared, while `writer.append()` (`frameParts` in `server/replay-writer.js`) measures the frame's members, whose JSON the room crate wrote ([27.3](27.3-tick-adapters.md#recorded-frames)), on the room thread before `replay-worker.js` compares fields, encodes deltas, hashes, and gzips. A ground, gate or body list a tick left alone is neither written nor sent again, and a changed one joins its records' kept JSON. Room-thread egress cost must be measured rather than assumed free.

## Schema 17: lines and delta frames (#901)

Whole-state frames made long default-size recordings unloadable: the browser reads an archive as one
string, and a 3,493-frame match was 565 MB, over V8's 536,870,888-character limit; a whole 36x18 match
was 11 GB ([42.22](archive/2026-11-27-pre-flip-evidence/42.22-tick-cost-attribution.md#recording-delta-evaluation-901)). Corey adopted the
design on #901 (D1–D5, 2026-11-14). `shared/recording-format.ts` owns the form, its encoder and every reader.

The archive is gzip text in lines (NDJSON). The first line is the header, which adds
`frameEncoding: 'delta-1'` and `keyframeEvery` (100). Each retained frame is one line: a **keyframe**
`{"state":…,"commands":…}`, byte for byte the frame's full JSON, or a **delta** `{"delta":…,"commands":…}`
against the previous *stored* frame. The last line is the trailer, `{"end":{"checkpoints":[…],
"recording"?:…,"diagnostics"?:…}}`. Older archives remain one JSON document with a `frames` array, and the
reader reads both.

A delta is a patch over the previous stored frame's state: `{"v":value}` replaces a value whole;
`{"o":{key:patch},"k"?:[keys]}` changes these keys of an object, with `k` the full key order whenever the
key set or order changed; `{"a":{"s"?,"d"?,"r"?}}` changes a list whose entries have unique keys, setting entries whole, dropping keys, and giving the full key order only
when it is not the keyed-list default (`shared/keyed-list.ts`, the same rebuild the live wire's layers use,
24); `{}` is unchanged. The key rule is fixed by the recording's header schema, never inferred from the entries: up to
schema 19 an entry's key is `id`, or `spec.id` for physics world bodies; from schema 20 (`RELATIONAL_SCHEMA`) it is
`playerIdx`, else `gateIdx`, else the older rule. The encoder is given the schema it writes and the reader takes it
from the header (`recordKeyFor`), so an old file decodes under its own rule even if an entry carries a field a newer
rule would prefer. A header with no schema reads as the oldest rule; a schema that is not a whole number is refused.
Changing the rule again needs a new schema, or a new frame encoding. Entities are replaced whole, never field by field, and commands are never deltas.

- **Base.** A delta's base is the previous stored frame, so a frame omitted under backpressure is never
  referenced, and no keyframe is forced after an omission. Every prefix of the archive is self-consistent.
- **Keyframes.** The first frame, every `keyframeEvery` stored frames, and early once the deltas since the
  last keyframe exceed `keyframeEvery × EARLY_KEYFRAME_SHARE` (1/8) of its size, which happens only when
  state churns: then a keyframe costs little more than the deltas and keeps seeks short. The rule as first
  approved, one keyframe's size, cut a keyframe every 13 frames on 12x6 maps and more than doubled the
  archive (6.8 MB against 2.98 MB for a whole match), so Corey chose the eighth (#901, 2026-11-14). A state
  that is not a plain object is stored whole and the next frame is a keyframe.
- **Integrity.** The metadata `sha256` covers the stored lines (above). Each checkpoint `{ frame, sha256 }`
  is the SHA-256 of a frame's full JSON, taken by the writer for the last frame before each keyframe and
  for the final frame. A delta that rebuilt wrongly leaves the frame wrong until the entity is written
  again, so a checkpoint catches it and names the interval. Tools and tests check checkpoints
  (`checkpointFailures`); the viewer does not. Hashing every rebuilt frame was rejected: it would bring
  back most of the full-state byte work for errors that heal within one interval (#901 D3).
- **Readers.** Old readers cannot read lines at all, so recordings declare `minSchema` 17. Readers apply
  their own policy to the header before any frame (`onHeader`; the viewer uses `recordingFit`). Damaged
  input fails as damage: an unknown encoding, a delta with no base, a missing key or id. A file missing
  its trailer reads as `truncated`.

## Presentation descriptor (schema 6)

Schema 3 named the content and kept its tables out of the header; schema 6
still does. Since #386 a new recording's header also carries `presentation`, once,
beside `contentId`: the display descriptor of [22.7](22.7-content-and-presentation.md#presentation-descriptor)
(weapon and kit labels, default ammo, role capacities, duration and charge
ticks). It is display data, not the tuning: nothing in it can rebuild or
resimulate the match. The room service builds it from the pinned content before
the first frame and the writer only serializes it. Frames, commands, frame key
order and the retained-frame digest are unchanged, and no frame, projection or
input carries it. `minSchema` stays as before, so older readers ignore it.

A reader resolves display metadata with `resolveRecordingPresentation` in
`shared/presentation.ts`, in order: a valid embedded descriptor naming the
header's `contentId` (even content this build does not ship); the retained
descriptor of a known shipped id; otherwise none (`source: 'unknown'`, shown as raw ids and unavailable values).
Present frame values (ammo, `duration`) beat all of these.
An unusable or missing descriptor never makes a playable schema 10+ archive a format error;
`recordingFit` alone decides that.

## Diagnostic markers (schema 5)

A recording may end with `diagnostics: { marks, dropped? }` in its trailer (the `end` line since
schema 17, a top-level field after `frames` before it), written only when there is something to say,
as `recording` is. It was additive (`minSchema` unchanged) and never touches frames or the digest.
They are in a trailer, not in frames, because a frame is omitted whole under storage pressure, which
is when a stall is most likely. `writer.mark(marker)` keeps at most `MAX_DIAGNOSTIC_MARKS` (512); later
ones are counted in `dropped`. A crash `.partial` file loses the trailer, which is acceptable.

A mark is `{ tick, kind, ... }`. `server-stall` is
`{ tick, kind, wakeMs, owed, simulated }` (`simulated` is the steps actually taken, fewer than the budget if the match ends), raised by the room's catch-up step in
`advance` when more ticks are owed than `MAX_CATCHUP` allows. Tick numbers stay
continuous after a stall (wall time is lost, not ticks), so the mark is the only evidence in
the replay. Readers treat marks as untrusted: `createReplayTimeline` keeps known kinds at
valid ticks, in tick order, and reports `droppedMarks`. Client-reported kinds
(`frame-drop`, `packet-gap`, `manual`) arrive as a `diagnostic` message (24) and are written
as `{ tick, kind, playerId, reportedTick, arrivalTick, startTick?, count?, worstMs? }`.
A dev teleport (24) is not a mark but a command, `{ type: 'teleport', id, x, y }`, in the
frame after it, whose state already shows the player there.
A change of role or kit in the lobby (#235) is a command, `{ type: 'choose', id, role, kit }`,
beside the joins in the first frame, which already shows the player in their chosen place.
A dev pause (24) is `{ tick, kind: 'pause', pausedMs }`, written when the room resumes or
ends: no tick passes while paused, so it sits between two consecutive frames and is the
only sign of the pause in the replay.

The viewer draws one pip per mark over the scrubber (`#replay-marks`), distinct by shape as
well as colour (square red stall, triangle orange client drop or gap, circle blue manual, narrow lime bar for a dev pause), with
the mark named in its tooltip. Activating a pip seeks `MARK_LEAD_SECONDS` (2) before the tick
and follows the reporting player when the roster has them. Marks whose pips
would overlap (`clusterMarks`, from the rendered thumb travel and pip width, recomputed when
the track resizes) share one pip showing their count; it opens a list, so a stall and the
reports from several players at one tick each stay individually selectable. The frozen fixture and `version` are unaffected.

## Bounded recording

The room scheduler never waits for replay storage. The writer accepts immutable
serialized frames into a bounded queue of uncompressed pending data, including
bytes handed to gzip but not consumed. By default the bound is the larger of 8 MiB and
the header plus four frames of the size being appended, so it grows with the map: a
72x36 frame is about 3.3 MiB ([42.22](archive/2026-11-27-pre-flip-evidence/42.22-tick-cost-attribution.md)). Gzip/output stream buffers
have their own bounded high-water marks. An incoming frame that exceeds available
queue capacity is omitted in its entirety; no command/frame fragments are written.
The writer resumes accepting frames when capacity returns. It never retains
mutable snapshots.

A room opens its recording as soon as its match is prepared, not at the start (#1088), and adopts
the match once the writer reports the header taken into gzip (`opened`), or after five seconds
if it has not. At 36x18 the header, which carries the map, is about 6.6 MB of JSON, and a frame is
about 1.06 MB. Opened at the start, the header was still being compressed when the start's ticks
arrived (one room alone dropped ticks 3–5). The budget beside the header held only four frames,
and the first tick's catch-up burst outran it. The header's bytes, the frames and the archive are
unchanged; only when the header is written moves. Nothing is recorded before the start. A file
store creates its file only when the first frame or the trailer reaches the worker, holding the
header's compressed bytes until then, so a room that retires or closes before its start discards
the recording (`discard()`) and leaves no file. An unstarted prepared room therefore holds one
recording worker. The changing top-level fields and commands are serialized on the main thread,
as key and JSON pairs (#728). The recording worker owns the stored form (#901): it compares each
field's text with the previous stored frame's, parses only fields that changed, and writes a keyframe
or a delta; it then hashes and compresses the line and takes checkpoints. For item lists, gate lists and
published body lists, the writer sends the JSON only when it differs from the worker's kept copy.
For item, gate and body publications, the shared serializer caches each frozen record's JSON and UTF-8 length.
The array's byte count is the sum of those lengths and the bracket and comma bytes. Caller-owned lists use
whole-list serialization, with the same-list shortcut for settled body lists. An omitted frame cannot advance
the worker's cache or the encoder's base.

The main thread reserves each accepted frame's full uncompressed line length (what a keyframe
stores, and more than a delta) until the worker's gzip write callback acknowledges consumption. The budget
therefore includes messages waiting in either thread and bytes offered to gzip,
without depending on how quickly the worker receives messages. Production file
streams live in the recording worker. Injected Writable outputs use an
acknowledged compressed-chunk bridge: the worker waits for the output callback
before sending the next chunk. Worker errors and unexpected exits fail only the
recording; abort and finalization deadlines also terminate the worker.

## Playback

The viewer reads an archive as it arrives, line by line (`readRecordingStream`), and rebuilds every
frame once at load: consecutive frames share unchanged values, so memory follows what changed, and a
seek is a lookup. No string ever holds the whole archive, so its size is not bounded by the longest
string the browser can hold. Archives from schema 16 and earlier are one document and are still read as one.
Rebuilt frames are shared, so nothing that reads one may modify it. Downloading saves the stored file,
named by the server (`.ndjson` from schema 17, `.json` before); it is never parsed or rebuilt for that.

Replay playback restores recorded states directly, supports seeking by authoritative tick, and is independent of simulation determinism. Missing intervals hold the latest known state and display a missing-data indicator; no missing state is reconstructed. Full-map viewing is restricted to published recordings, which may be explicitly partial. This preserves exact retained game states, not pixel-identical visual effects; decorative animations use render time. Same-runtime deterministic simulation is tested separately, but cross-platform input-only reconstruction is not claimed. Abrupt power loss can leave an incomplete `.partial` file that is retained but excluded from archives; crash-file salvage remains separate from recovering a bounded live recording after temporary pressure.

Playback advances by recorded ticks, chooses the latest retained frame at or
before the playhead (last duplicate wins), and holds it through missing intervals.
Before the first retained tick it shows that first frame with a missing-data
indicator. Gaps and incomplete tails are labelled; do not extrapolate projectiles
through missing intervals. Dense schema 10+ recordings remain playable. Archive rows
label partial recordings. Sparse playback must not pretend omitted outcomes or
commands are known.

The render playhead retains fractional ticks at every playback speed. Only frame
lookup rounds down to an authoritative tick; rounding the stored playhead loses
elapsed time, and rejecting fractional queries freezes displayed playback.
Presentation alpha is zero on missing ticks, including leading gaps and tails.
Motion is interpolated only between two consecutive retained ticks
([25](25-pacing-and-rendering.md#replay-playback-timing)); a frame whose next tick was
omitted holds its recorded positions, shots included.
The test-design consequence of that fractional playhead is in
[25](25-pacing-and-rendering.md).

## Writer and store API

Writer API: `append(state, commands)` returns true if retained, false if omitted;
`droppedFrames` counts omissions; `failed` is an Error or null; `abort(error)` is
idempotent; `finish(result)` returns one shared completion promise. `opened` settles once the
header has been taken into gzip or the recording failed, and never rejects. `discard()` gives up a
recording that has retained no frame without reporting a failure, and returns false once a frame
was retained. `blocked` may
remain diagnostic but must never control match advancement. Start/serialization,
stream, abort and publication failures are contained. Streams are destroyed on
failure, rejections are observed, and no success is published after failure.
Finalization has a default five-second deadline so a permanently stalled sink
cannot hang shutdown. Queue/deadline options are injectable for tests. A stalled
live sink stays memory-bounded and is terminated no later than finalization.

Store API: `start(header, { onError } = {})` forwards writer errors to the room;
the existing single-argument form remains valid. The room catches synchronous
start/append errors, clears accepted recording commands even after recording
fails, and continues normal fixed ticks and broadcasts. Typed `replay-status`
messages carry `status: 'partial' | 'failed'` and a user-facing message. Notify on
each status transition, and send the current status to late joiners. Replay-only
failures must not use the generic connection-error path. Finish/publication errors
are reported once and never send `saved`. Service finalization also has a bounded
deadline for adapters that never settle; late completions cannot send success.

## Verification

Verification: exact rebuilt frames, checkpoints and the stored-line digest
(`tests/recording-format.test.js`, `tests/replay-writer.test.js`; whole matches with the opt-in
`tools/perf/recording-compare.mjs` witness, run when the frame encoding changes), queue bounds and ownership,
recovery after pressure with tick gaps, zero retained frames, synchronous start/
append failures, async stream and publication failures, stalled finalization,
idempotent close, continued input/other-room ticks, late joins, sparse playback
and live status UI. Run full checks/browser suite and isolated server/client
benchmarks. Owner-only access, retention, BSON, process isolation and crash-file
salvage remain separate follow-ups.

## Physics Lab diagnostic recordings

The Physics Lab exports `last-exit-physics-lab-2` (#1391) with pinned map and
content, ordered actions, retained match tick frames and private diagnostic
samples. Import reruns the actions through the same driver and compares the
frames exactly. `last-exit-physics-lab-1` exports (the retired [P9 record](archive/2026-12-10-evidence/42.20-physics-p9.md))
require a checkout with the pre-#1391 Lab driver, such as `38cbd27e`, for exact
reruns. These are local diagnostic formats. Production replay readers, schema
and rules identity are separate.
