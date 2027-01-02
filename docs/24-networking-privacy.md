# 24. Networking and privacy

Accepted encoding direction and candidate field precision (#1093) are in
[24.1](24.1-wire-encoding-design.md), with measurements in
[42.47](42.47-wire-encoding.md). The backend is selected: the descriptor codec D (24.1,
[42.54](42.54-field-typed-codec.md)). Live adoption (#1131) is staged (24.1 "Adoption status").
Stage 2 introduced binary `state` messages. [State encoding](#state-encoding) covers the
JSON debug option and split delivery as binary `fast` and `slow` messages.
Stage 3 (`WIRE_VERSION = 6`) closed the schema: match constants travel with the map, "none" is absent, unread fields left, and every state names its roster revision ([Schema closure](#schema-closure)). The lossy-transport delta design (#1094)
is [24.2](24.2-lossy-transport-deltas.md), implemented under #1095 (24.5 stage 3). The per-field data model of the
live state, and the engine-side choices that shape a typed wire, are in
[24.3](24.3-wire-data-model.md) (historical inventory and remaining proposals). The implemented relational data strategy,
static geometry split and structured localized event design (#1146) are in
[24.4](24.4-relational-data-model.md). The transport, WebTransport from a Rust edge with this WebSocket as its fallback
(#1095, [27](27-rust-path.md)), is [24.5](24.5-transport.md): stages 1–3 are built, and stage 4 is #1207.

The rules this mechanism enforces are in [15](15-information-rules.md).

Dynamic-physics prediction and projection ([29.2](29.2-physics-state-networking.md))
are implemented and required (#920, #975, #976). Movement prediction and reconciliation
are implemented; exact reconciliation is not promised for hidden contacts.

| Child | Load for |
| --- | --- |
| [24.1](24.1-wire-encoding-design.md) | The accepted wire-encoding direction, candidate precision and the adoption status of the descriptor codec D |
| [24.2](24.2-lossy-transport-deltas.md) | The lossy-transport delta design: reliable slow layers, acknowledged-baseline datagrams for fast state |
| [24.3](24.3-wire-data-model.md) | The engine data model proposals for the wire (the measured pre-relational inventory is archived) |
| [24.4](24.4-relational-data-model.md) | Relational data strategy, keyed outward IDs, static geometry split and structured localized events |
| [24.5](24.5-transport.md) | Transport: WebTransport from the Rust edge with the WebSocket fallback, the link and the stage contracts |
| [24.6](24.6-dev-view-and-directed-presentation.md) | The dev view (`DEV_TOOLS`, pause, teleport, take over) and the directed presentation modes |
| [24.7](24.7-input-timing-and-lag-compensation.md) | Tick-stamped input, the input buffer and its clock, latency measurement and lag compensation |

## Wire protocol and middleware boundary

`join`, `match` and `choose` accept any string as an optional kit name. The directory
forwards a match request's preference to the selected room. For a new seat, an
omitted or unavailable name selects the default preference (`warden`). If the
room's pinned content also lacks that kit, the seat keeps its roster kit.
On `choose`, an omitted or unavailable name keeps the current kit when staying
in place or the destination seat's kit when changing roles. The room records
each accepted command with the resulting role and kit in admission order.

`shared/protocol.ts` is the single transport-free source of truth for the live wire protocol (#957), imported directly by the client's modules under `public/` and re-exported with server-only room/seed helpers by `server/protocol.js`. It owns `WIRE_VERSION`, WebSocket message names (`CLIENT_MESSAGE`, `SERVER_MESSAGE`), close codes and reasons (`CLOSE_CODE`, `CLOSE_REASON`), HTTP endpoint paths (`HTTP_ENDPOINT`), rate and buffer limits, TypeScript payload contracts, the inbound validator (`validateClientMessage`), and checked outbound builders and validators (`validateServerMessage`, `assertServerMessage`, and the server message and HTTP response builders). Every outbound WebSocket message in `server/` is constructed through those checked builders and validated at `send()` in `server/room-views.js`, and every HTTP JSON response in `server/http-api.js` is built through its checked HTTP response builder. Domain-specific sub-contracts remain with their owners and are referenced rather than duplicated: live projection allowlists in `rust/room/src/schema.rs`, keyframe/delta layers in `shared/frame-layers.ts`, discovery deltas in `shared/discovery.ts`, content/presentation descriptors in `shared/presentation.ts`, replay headers/frames/marks in `shared/recording.ts`, and chain snapshot encoding (`CHAIN_WIRE_VERSION`) in `map/macro/src/chain/saving.ts`. A boundary test in `tests/server-boundaries.test.js` fails if `server/` or `public/` sends or dispatches on a wire message not named in `shared/protocol.ts` or constructs raw server/HTTP envelopes outside the checked builders.

`WIRE_VERSION` (`shared/protocol.ts`) numbers the live wire contract, and is also the descriptor codec's schema version ([State encoding](#state-encoding)). A change that a page built for another version could misread bumps it: a WebSocket or datagram message, field, enum value or encoding that the page sends or reads, or an HTTP field the page acts on, such as `/api/client-config`'s. An additive field that no page reads except into its diagnostic report does not: the split delivery's `/api/health` counts kept the version unchanged ([24.5.1](24.5.1-stage-3-contracts.md) "Reporting"). It guards version skew: `join` and `match` name the version the page was built for, and a request naming another is refused with a reload notice. The version-by-version record of what each bump added is archived in [24 wire version history](archive/2026-12-10-network-history/24-wire-version-history.md).

`GET /api/health` reports `rulesVersion`, `physicsVersion` and `wireVersion` under explicit names (replacing the ambiguous `version` field), and counts the split delivery's `fast` messages and their overflow ([24.5](24.5-transport.md#stage-3s-contracts) "Overflow"). `GET /api/client-config` reports `wireVersion` and the server's `devTools` policy (`none`, `owner`, `all`) alongside its deploy defaults and `presentation` so the browser checks `wireVersion` skew and learns whether open rooms are listed once on startup rather than polling `/api/health` on every room refresh. It also carries `webTransport`, the Rust edge's port and certificate hash when one is linked, or null ([24.5](24.5-transport.md#stage-1s-contracts)). For the fast part's rounded fields (24.2 decision 3), a rebuilt fast frame equals the projection as transmitted (24.2 "Quantization boundary"). A body's owner may be `container`, with its core number in map order, its variant (`gun-case`, `starred-case` or `ammo-canister`) and whether it is open. An input may nominate `{ kind: 'container', id }` as its interaction `target` ([Client authority](#client-authority)). Containers are projected by reach, as props are, and never carry their roll. The public map payload withholds `GameMap.containers`, which recordings keep. `Body` poses travel as `exact` numbers (`rapier2d-f64`) instead of `f32m`/`f32`. The shotgun weapon ID is `shotgun`, the ammo families are `pistol`, `automatic` and `shotgun`, and `ammo-canister` is an ammo variant (#1487). The `smg` weapon model (`content-weapons-1`, #1522) leaves the ammo family enum unchanged, and the `chain-link` obstacle kind is in the map payload (#1715). The reload counter keeps its existing encoding.

Every inbound WebSocket message passes through `acceptClientMessage` in `server/protocol.js` before room dispatch. Malformed messages (non-object JSON, unknown `type`, or invalid fields) are dropped—or answered with the existing refusal message for `join` (`error`), `choose` (`choose { ok: false }`) and `teleport` (`teleport { ok: false }`)—while incrementing `session.rejectedMessages` and logging a rate-limited warning (`REJECT_LOG_INTERVAL_MS`). When the server runs with `strictProtocol: true` (enabled in `tests/helpers/browser.js`), any rejected message throws immediately so browser integration tests fail on client/server protocol drift. Wrong-moment messages caused by normal client/server races (such as `start` or `choose` arriving just after match start, or `input` arriving as a match finishes) pass schema validation and are ignored by room state; they are never counted or logged as protocol rejects. Escalating malformed messages or repeated rejects to a socket close with client-side recovery is wanted, but requires its own recovery design and is left out of scope for #957.

`join` separates connection `mode` (`'player' | 'spectator' | 'dev'`) from player `role` (`'contestant' | 'gladiator' | 'any'`). `welcome` preserves its three mode-specific variants, all sharing `room`, `owner`, `devTools`, `ready`, `paused`, `contentId`, `presentation`, `map`, `state`, `roster`, `constants` and `stateEncoding`:
- `player` (`PlayerWelcomeMessage`) carries `id` (the assigned `PlayerId`), `resumeKey`, `started`, `matchmade`, and `startsAt`, with the waiting-yard or live `map` and `state` (the player's `role`, `kit` and `seat` arrive in `state` and `lobby`, not on `welcome`).
- `spectator` (`SpectatorWelcomeMessage`) carries `id: null`, `spectator: true`, and `spectatorDelayTicks`, omits `started`, and carries `map` and `state` once `ready` is `true` (`null` while the map is still generating).
- `dev` (`DevWelcomeMessage`) carries `id: null`, `spectator: true`, `dev: true`, and `started` (with `devTools: true`), and carries `map` and `state` once `ready` is `true` (`null` while the map is still generating).
These three variants are preserved as-is until `join`/`welcome` are revisited for middleware.

### State encoding

`state` messages are negotiated per connection (#1131, [24.1](24.1-wire-encoding-design.md)); the server never
infers an encoding from a failed decode.
- **Asking.** `join` and `match` carry `wireVersion`, the `WIRE_VERSION` the page was built for, and
  `stateEncoding`, `'binary'` (the default) or `'json'` (`STATE_ENCODINGS`). A request naming another wire
  version is refused before anything else is sent, with `STALE_CLIENT_REASON` telling the page to reload; a
  matchmaking request is answered with that `error` too. Older tools that omit `wireVersion` are not checked.
- **Granting.** `binary` is the descriptor codec (`shared/wire-schema.ts`), whose schema version is
  `WIRE_VERSION`. `json` is a debug encoding of the same projection, granted only to a session the `DEV_TOOLS`
  policy admits ([Dev view](24.6-dev-view-and-directed-presentation.md#dev-view)); otherwise the join is refused with an `error`, never given binary
  instead. The welcome's `stateEncoding` confirms what the connection will be sent.
- **Reading.** The client (`public/room-connection.js`, `public/dev-view.js`) reads `state` only in the encoding
  its welcome confirmed, and closes with a notice on anything else, including bytes the codec refuses. A page
  opened with `?wire=json` asks for the debug encoding.
- **Delivery.** Player sessions with datagrams and binary encoding receive `fast` datagrams and
  `slow` stream messages, both binary ([24.5.1](24.5.1-stage-3-contracts.md)).
  Other sessions receive `state` on the stream in Codec D or the negotiated JSON debug encoding.
  Since `WIRE_VERSION = 14`, `welcome` and `ready` envelopes
  travel as gzip-compressed JSON frames (`GZIP_FORMAT`, `0xd2` + `WIRE_VERSION` varint + gzip bytes, #1201) so
  initial map payloads shrink by ~12× over lossy or high-BDP streams. Inputs and control messages
  such as `lobby`, `seats`, `ping` and `error` use plain JSON text.
  `broadcast` encodes each distinct (view, keyframe set, encoding) payload once and shares it between sessions,
  as before. In a room a binary payload is a `Uint8Array` and text is a string. A room on its own thread
  (#1089) transfers both as bytes with a `binary` flag, and the socket sends a binary frame only for those.

### Schema closure

Stage 3 of #1131 applied [24.3](24.3-wire-data-model.md)'s proposals 3, 6 and 8, with Corey's decision on the
rest of 8 ([17.4](17.4-live-service.md) #17). Snapshots and recordings are unchanged.
- **Constants once.** No frame carries `version`, `duration`, `physicsProfile` or
  `predictionMotor`. (`cellChargeTicks` left snapshots, frames and the descriptor in #1538: a battery holds whole charges.)
  - `welcome` and `ready` carry the map's `constants`, `{ physicsProfile, predictionMotor }`, or null with no
    map; the content descriptor already names duration.
  - The client's normalizer (`envelope`, `withMatchConstants` in `shared/relational-frame.ts`) puts the profile
    back on a frame with bodies and the motor on one with `self`, so readers see the frames they did.
- **One "none".** Own `reload`, `channel` and `respawnAt` are absent for none, never `null`. Own `bleed`
  (#1558, `WIRE_VERSION` 19) is present only while bleeding; no other player's bleed is sent. Own `burnt` (#1558
  step 5, `WIRE_VERSION` 21), the maximum health lost to burn, is present only once burned; other players' `maxHp`
  already shows the reduced maximum. Own `dash` (#2178, `WIRE_VERSION` 34), the end tick and direction of a Dash under way,
  is present only while it lasts, for prediction; no other player's is sent. Own `fling` (`WIRE_VERSION` 35), the end tick and
  starting velocity of the momentum a grappling hook left, follows the same rule. Own `bleedDrained` (#1572, `WIRE_VERSION` 23), cumulative health drained by
  bleed, and `hitDamaged` (#1572, `WIRE_VERSION` 23), cumulative health removed by hits/hazards after shield
  absorption, are present only once positive; no other player's is sent. Own `reloadsCompleted` (#1614, `WIRE_VERSION`
  30), cumulative completed reloads, is present only once positive; no other player's is sent. Inventory slots stay
  positional, `null` when empty.
- **No unread fields.** `directed` left, since the client knows how it joined. So did own `cell`, `nodeId` and
  `attackCd`, body `omega` and `sleeping`, and item `droppedBy`, `pickupAfter`, `nodeId`, `instanceId` and
  `lineageId`. A reload names its slot only. The
  map payload's items go through the same item contract as frames. A field is added when something reads
  it. [Wire 36](#gladiator-projection-wire-36-2223) restores `attackCd` for
  hunters with weapon recovery to display and predict.
- **Roster revision.** `welcome`, `ready` and `seats` each name the `rosterRevision` (in `seats`, `revision`) of
  the roster they deliver, and each `state` names the revision it was projected against as `rosterRevision`,
  added by the transport rather than the projection.
  - A revision names a roster's content within its room (`server/room-views.js`). A delayed view therefore names
    its captured frame's roster, and the yard's and the match's never collide. It identifies a roster; it does
    not order rosters.
  - A session is sent `seats` when its next state names a revision it does not hold, not every tick; a welcome
    or ready sets the one it holds.
  - The client refuses to draw a frame against a different roster revision than it holds, or before it holds
    one, closing with the unreadable notice. On one ordered socket that cannot happen; what a client does without the roster on a
    lossy transport is #1094's to decide ([24.2](24.2-lossy-transport-deltas.md)).

Validation is transport-free and session concerns sit behind a minimal session interface (`id`, `deliver`, `close`, `rejectedMessages`) so room lifecycle, matchmaking, session admission/reconnection (`join`, `match`, `welcome`, `lobby`, `error`, `ping`/`pong`) and connection state can be absorbed by room middleware (Colyseus was the leading candidate; it is retired as one since 2026-11-17, kept only as lobby-pattern guidance, [27](27-rust-path.md)) while game update, visibility projection, layered frame encoding, lag compensation and recording stay ours. When evaluating Colyseus against this seam, note three specifics: Colyseus 0.16 replaced `@filter` with `StateView` for per-client visibility; Colyseus 0.18 added built-in client prediction and input handling, so `input` is not automatically application-owned; and our 60-tick spectator delay projects a historical frame rather than current room state, which does not fit live schema state sync and keeps state/projection delivery on our own message path unless delayed spectators move to a downstream consumer ([Two-tier spectators](#two-tier-spectators)).

### Gladiator projection (wire 36, #2223)

For a hunter with a build, `self.attackCd` carries positive ticks of weapon
recovery, including after the public tell ends. The field disappears when
recovery ends. The owner uses it to predict Hammer run and time FIRE alongside
`build.attackTotal` and Hook's `build.reloadUntil`.

Admitted players can carry `hunter` presentation state, the strongest `frost` mark count and a recent `slamAt`. Hunter casts expose their current tell, with expired attack, skill, lunge and ultimate details cleared before projection. The viewer's own record can also carry `launchUntil`, private `build` and `journey`. The build holds draft choices and offers, ability and weapon state, recovery and death counts. Its `frosted` list includes only targets admitted to that viewer. Journey holds the origin, destination and travel ticks. While travelling, the player receives no heard-gunfire cues. Directed views carry the observed presentation fields for all players and omit private build, journey and launch state ([15](15-information-rules.md)).

### Traps and freeze (wire 37, #2248)

The runner's `self.frozenUntil` is the first tick that can accept movement after a
freeze. It is absent outside the lock. For partial stacks, `self.chillThrough`
gives the last movement tick at each level of slow, starting at one mark.
It combines all hunters without identifying them. Other players receive the
visible actor's strongest `frost` count and the Ice hunter still gets its own
marks on visible actors. The predictor consumes inputs during the lock and
resumes with any remaining slow. The `shatter` effect follows the ordinary
effect filter. A `camera-flash` also requires the viewer to be the contestant
who triggered it. Other players, dev views and delayed spectators receive no
flash. The effect carries the sensor position and full camera range. The
recipient's identity stays in the core.
Both sides derive camera bearings from the static map and content. Wire 37
retires the sneak button. The input sanitizer discards that field if supplied.

### Hunter status and spider silk (wire 38, #2256 and #2258)

`MatchState.hunters` lists the pursuit-kit seats even outside body range.
Each row names a roster `playerIdx` and a `down` flag. Only a gladiator
view gets the `respawnAt` tick of a down hunter. Contestant and directed
views omit the deadline. The client joins names and kits from the roster
revision for that frame. This list grants no actor, body, position or build.

An admitted spider can carry `web` (the five world-space pins `seamA`,
`seamB`, `footA`, `footB`, `trip`, walking multiplier `speed` and
`crawlTicks`), whether it is `awake` and, during emergence, `emergeAt`.
The target stays private. The predictor uses only silk present in its frame.
[15](15-information-rules.md#gladiator-stations-and-casts-2223) covers what the client displays.

### Station lamps, turret motion and coolant (wire 39, #2261)

The gladiator client sets `stationOpen` while reading the station panel.
The tick checks that the hunter can interact with a station at the solved
position. The client supplies neither a source ID nor a light deadline.
The optional `litStations` array names lit map stations within ordinary
transport reach. The renderer requires sight of the pad. A lamp reveals
neither a traveller's identity nor an arrival time.

An admitted turret can carry absolute `deployedAt` and `retractAt` ticks.
These describe the stroke of the mount. Only a raised gun tracking a
visible target sets `aiming`. The target stays private. The Ice hunter's
remaining `coolant` travels in the owner's `build`. Capacity and costs
come from the match's kit tuning.

## Client authority

Clients send bounded movement axes, aim, button state, monotonic sequence numbers and, on every input, the tick it is for (#1096, [below](24.7-input-timing-and-lag-compensation.md#tick-stamped-input)). One-shot commands ride along only when sent: `reload`, `ultimate`, `recover`, `draft`, `dropAmmo`, and `transit`, a station id of at most 64 characters naming a gladiator's transit destination (#692, 14). A destination is checked against the map when the tick spends it, so an unknown one is refused there. `draft` is an integer from 1 through 65535 encoding `1 + 3 * already picked + offered column`. The tick validates the choice against the current offer.

`target` nominates the interaction's target ([27.2](27.2-tick-architecture.md#rules) R8): `{ kind: 'extraction' }`, a gate by its `gateIdx`, a charger or transit station by its id, or a ground item by its outward id (#1164), which the receive boundary maps back through the match's key. The new tick validates only that target and never falls through to another, so a nomination that is malformed or names nothing on the map allows no interaction at all, neither the default target nor a rail destination, while movement and combat stand. It reaches the core as `unresolved`, which rejects a pressed interact with it, so the rejection is in that tick's events ([27.2](27.2-tick-architecture.md#core-changes-before-the-switch-3d4a)). An item's id must lie in the wire's id domain. The old tick ignores a valid target, and no client sends one yet.

Clients cannot set health, world positions, inventory, or match outcomes. The server expires stale input and checks interaction range, cooldowns, collision, and extraction availability. Local movement is predicted with the same collision code and reconciled from authoritative snapshots.

Input is buffered per player and a tick spends at most one. That is what makes reconciliation exact, and it replaced coalescing rather than refining it: clients send on their own interval, so two messages can land between two ticks and none between the next two, and a merge applied one movement step where the client had already predicted two while a late packet applied the previous step twice. Both directions diverged, on a large fraction of ticks, and reached the player as a correction indistinguishable from a real one. Latching went with it — a one-shot press needed rescuing only because a merge could erase it, and nothing is merged now.

A client may also send `{ type: 'diagnostic', kind, tick, startTick?, count?, worstMs? }` to flag a performance problem for the replay (26). It is metadata beside inputs, handled before the `input` branch, and is never queued, recorded as a command or read by the simulation. `kind` must be `frame-drop`, `packet-gap` or `manual`; numbers are rounded and clamped, and anything else is ignored. `tick` is the tick the client was drawing, which lags the server by its receive buffer and round trip, so the server holds it within `MAX_DIAGNOSTIC_LAG_TICKS` (150) before the tick it arrived at, never after, and records the reported tick and the arrival tick as well. A session may send one per `MIN_DIAGNOSTIC_INTERVAL_MS` (250) and `MAX_DIAGNOSTICS_PER_SESSION` (64) per match; spectators' reports are ignored. The client sends episodes, not samples: a run of frames over 50 ms or packet gaps over 150 ms is one report with its first and last tick, count and worst value (`public/diagnostics.js`). A visibility change ends the open episodes and forgets the previous frame and packet times, because frames stop while a tab is hidden and the first one back would otherwise measure the whole absence; nothing is reported for the time away. The `B` key and the flag button send a `manual` report.

Two sequence numbers are kept, and the split is the point. One records what was *accepted*, guarding ordering and duplicates on arrival; `lastSeq`, the one transmitted, records what a tick has *spent*. Acknowledging on arrival would tell a client an input was applied while it is still waiting in the buffer.

### Tick-stamped input and lag compensation

<a id="tick-stamped-input"></a><a id="lag-compensation"></a>

Moved to [24.7](24.7-input-timing-and-lag-compensation.md): [Tick-stamped input](24.7-input-timing-and-lag-compensation.md#tick-stamped-input) and [Lag compensation](24.7-input-timing-and-lag-compensation.md#lag-compensation).

## Potential visibility

The server is authoritative over what could become visible, not over what is visible. It transmits everything within a generous radius of a viewer, plus anything a reveal has exposed at any range, and leaves line of sight to the client. That removes the latency and the pop that a per-tick server side sight test causes when something steps out of cover, and it gives the renderer the data it needs to shade rather than erase. The trade is explicit and deliberate: that radius is also how far a modified client could see through walls, so it is a tuned constant rather than the whole map. True line of sight stays server side and stays authoritative wherever it decides an outcome — bot targeting, ability reach, hit resolution — none of which may depend on anything a client asserts.

Filtering is field-level as well: another player carries only what the renderer draws, while inventory counts, ability timers, bot status, and input bookkeeping stay with the player they belong to, and replay-only bookkeeping is never broadcast. Recordings keep the complete state; a live view is a projection of it and must never differ where the two overlap, except that IDs drawn from match-wide counters reach live clients through a per-match keyed one-to-one mapping, so a live ID is a keyed view of the recorded one ([24.4](24.4-relational-data-model.md#keyed-outward-ids-1164)). Every consumer of the transmitted state applies the client side sight test, the minimap included, since a surface that skipped it would quietly become a wallhack. This is not a complete production anti-cheat system.

The wire schema (`rust/room/src/schema.rs`, [27.5](27.5-remaining-migration.md)) explicitly lists the live frame, own-player, equipment, gate, trap, projectile, effect and event fields, and the room crate's views (`rust/room/src/views.rs`) are built from those records alone. Source-key order and optional-field presence are retained for existing serialized output. Adding simulation bookkeeping now requires deliberate opt-in before it appears in those payloads. Wire version 4 separates `self` from observed `players`, both keyed by numeric `playerIdx`.
Seat metadata (`id`, `name`, `role`, `kit`, optional contestant `seat`) is delivered in the
welcome/ready `roster` and reliable `seats` updates ahead of matching state, each `seats` naming the roster
revision that state then names ([Schema closure](#schema-closure)). The selected
captured frame supplies delayed-view metadata. Body poses are authoritative for active
actors and physical items; bodyless players retain `x`/`y`. Static gate geometry stays in
ordered `map.gates`; dynamic `state.gates` holds only `gateIdx`, `open`, `locked`.
Numeric body owners and tether endpoints are filtered together, and shape omission is
relative to the exact baseline generation. Structured events retain event-time names and
use the shared formatter. See [24.4](24.4-relational-data-model.md) for these contracts.

Own-player projections carry authoritative map discovery (`discovered`) as a plain list (#275); room-views encodes it via keyframe-then-changes deltas for live delivery; other players and directed/spectator views never receive it, and recordings omit it since it is reconstructible by a pure fold. Own-player projections likewise carry heard gunfire (`heard`, #684, 15) as a plain list of `{ x, y, tick, until }` cues, present only while one lasts, so frames under other contents are unchanged; it is small and short-lived, so it is sent whole rather than as a layer, and it reaches no other view and no recording. Static welcome-map content still follows the prototype map contract, and permitted fields retain their current types: these lists are not a protocol migration framework or full schema validator.

Searchable static cars (#1978, `WIRE_VERSION` 33) expose `map.trunks` with obstacle ID, container index, rear point and outward normal. The public map omits tables and labels. A player's optional `openedTrunks` lists the opened indices within potential range of the rear point. A directed view receives all opened indices.

Blood (#1558 step 4, `WIRE_VERSION` 20) is a keyed list `blood` of `{ id, x, y, fromX, fromY, thrown, landed, until, radius }`, present only while some lands within the potential radius, so a match without bleed sends what it did before. `radius` (#1570, `WIRE_VERSION` 22) is how far the decal reaches, sized by how full the bleeder's pool was. Its `id` is the match's count of drops, keyed outward in its own domain ([24.4](24.4-relational-data-model.md#keyed-outward-ids-1164)). The core admits it by its landing point, as projectiles by their position, and the TypeScript rules decide the same. Which decals a viewer has seen is its client's memory (15).

The [match audio proposal](25.1-match-audio.md#proposed-private-wire-field) describes a possible
extension for [nearby sounds](15-information-rules.md#proposed-nearby-sounds).

## Viewers and spectators

A connection is a viewer before it is a player. Each socket holds a connection id, and a player id only once it claims a slot, so a non-player client is a first-class case rather than a missing player. A viewer id matching no player receives the directed view: unfogged, the same shape a recording plays back, and the basis for spectator, patron, and presenter clients. The owner-key gate remains, and spectator state is delayed by 60 authoritative ticks (three seconds at 20 Hz) before it is broadcast, so an audience cannot use the directed view to relay current positions. Broadcast cost is per distinct view rather than per socket — every spectator shares one filtered, serialized delayed payload — so an audience does not scale the tick. Non-player clients hold no slot, start no recording, and have no input authority; giving patrons a way to affect a match means a separate validated command type recorded alongside each frame, not a widening of player input.

<a id="two-tier-spectators"></a>

### Proposed direction: two-tier spectators and viewer publication (#1123)

Status: proposed architecture ([17.4](17.4-live-service.md) #16, [28.1](28.1-deployment-topology.md)); nothing below is implemented yet.

- **Separate authoritative finality from viewer publication.** An authoritative tick from `advance()` (or a sealed frame if `#1096` later adopts a delayed input-acceptance cutoff with rollback) is distinct from viewer publication (projection, delta encoding, keyframing, and audience delay). Viewer publication consumes an immutable authoritative frame alongside the private evidence recorder ([26](26-recording-contract.md#proposed-viewer-publication)) without blocking on `#1096`'s input-timing evaluation, and with independent queues and failure isolation.
- **High-trust live viewers (admin / dev / caster).** Live omniscient connections stay on the room host alongside players as slotless viewers (`dev` under `DEV_TOOLS`, plus any future live caster role). A live caster must require **explicit authorization** before receiving undelayed omniscient state; it must never automatically inherit the `DEV_TOOLS` exception.
- **Low-trust delayed spectators and patrons.** Public/delayed spectators move downstream of the room onto a progressive viewer-safe stream using the directed view (`rust/room/src/views.rs`) with the closed field lists in `rust/room/src/schema.rs`, plus `publicMap` (`server/map-payload.js` via `server/match.js`). That consumer owns admission ([17.4](17.4-live-service.md) #6), configurable server-enforced delay before bytes reach untrusted clients (consistent with [17.4](17.4-live-service.md) #6), late-join bootstrap, reconnect/resume, bounded buffering, and match-end delivery. Validated patron commands remain a separate command path into the room's command validation, never player input authority.
- **Viewer-safe is not publicly accessible.** Projection stripping defines what fields a viewer payload may disclose; who may receive the stream or download an archive remains governed by explicit access and lifetime policy (`17.4` #3 and #6, `#1098`, `#1074`).
- **Shared primitives, decoupled wire/archive contracts.** Live wire (`#1093`/`#1094`) and `delta-1` recording (`#901`) stay separate contracts while sharing closed projection allowlists and keyed-list delta primitives (`shared/keyed-list.ts`). Forward-only progressive spectation over a bounded window does not require `#1102`'s arbitrary-seek archive timeline.

### Directed presentation modes and the dev view

<a id="directed-presentation-modes"></a><a id="dev-view"></a>

Moved to [24.6](24.6-dev-view-and-directed-presentation.md): [Directed presentation modes](24.6-dev-view-and-directed-presentation.md#directed-presentation-modes) and [Dev view](24.6-dev-view-and-directed-presentation.md#dev-view).

A socket that has fallen 512 KB behind skips state frames, which the next frame supersedes; every other message (a pause, a lobby change, a saved replay) is sent regardless (`deliverable` in `server/protocol.js`). A session's `deliver` says whether it sent, so a skipped frame is known not to have delivered a keyframe (below).

<a id="layered-frames"></a>

## Layered frames

P3 (#440) adds independent `bodies` and `tethers` layers alongside items/gates.
Every transform, angle, velocity, sleep/generation change participates in entry
comparison; moving loot changes its item entry as well. No static-layer revision
shortcut may suppress those changes. Existing per-view keyframe delivery covers
late joins, skipped sends, deletions and room replacement for these lists too.

Physics live projections are closed display records built from the captured tick.
Actors use the same potential-visibility authorization as their player record;
props use the potential radius plus their bounding radius, and item bodies also
require the ground item to be authorized. Unknown actor associations are omitted.
Observed opponent actor bodies carry pose, shape, generation and placement only;
their velocity is omitted, matching the observed-player contract. The viewer's own
actor retains its velocity for correction, as do non-actor physics props and every
body in a directed view. Angular velocity and sleep state stay in recordings only:
no client read them, so #1131 stage 3 removed them from every view. Closed body, shape and tether field copies
are owned by the wire schema (`rust/room/src/schema.rs`) alongside the other wire contracts. Every ID in them is
outward, in a directed view as in a player's.
A tether is omitted unless both endpoint bodies are authorized. No pending
commands, motors, force sources, contacts, engine settings or private gameplay
state accompany it. Delayed spectators project the complete delayed frame through
this same boundary, never today's world. The renderer also applies current sight
and actor concealment before drawing endpoints/tethers in a fogged view.
Props may draw when their geometry intersects current sight and camera coverage,
even if their center lies in shadow. Roof and crown concealment remains center-based,
matching the existing prop/loot policy. A visible edge alone does not make
a hidden center tether anchor visible: that tether is omitted. `view.ts` owns
this shape visibility rule alongside point/actor visibility, including camera
margin and roof policy. It clips the star-shaped sight fan to camera coverage
once per fogged frame, then uses shared shape bounds, containment and overlap.
An off-camera bounds reject precedes SAT/sight work. The physics presentation
adapter supplies shapes/radii without owning a separate visibility predicate.

A live `state` frame carries the map's items and gates as layers: each is sent whole once, as a keyframe, and then as the changes since that keyframe (#250). `rust/room/src/layers.rs` encodes them and `shared/frame-layers.ts` decodes them. The historical payload comparison is retained in [42.2](42.2-runtime-performance.md#layered-frame-payload-observations). Everything else in the frame is still sent whole every tick.

On the wire a layer is a plain list as before, or `{ k, set?, drop? }`: keyframe `k` with those entries replaced or added and those ids removed. A session that lacks keyframe `k` gets the same object with `all`, the keyframe itself. A keyframe never changes once cut. `all` is always the layer as it was when `k` was cut, never the current list, so a session given it late rebuilds the same frames as one that had it from the start. The client's decoder, one per socket, rebuilds the plain list before anything else reads the frame, so the snapshot buffer, renderer, HUD and prediction see the same frames as before. The rebuilt frame is identical to the projection, entry order included: the encoder cuts a new keyframe instead of sending a change set the decoder would rebuild in a different order. Waiting-yard frames, welcomes, `ready` and recordings carry plain lists. Recordings are unaffected, and the projection contract above holds for the rebuilt frame.

This is ordinary snapshot delta compression, and two choices fit it to this server:
- **Changes are against the keyframe, not the previous tick.** Every session on one view receives the same change set, so the payload stays shared and broadcast cost stays per view rather than per socket (above). Quake 3 and Source instead delta against each client's last acknowledged snapshot, which is smaller per tick but encodes per client. Here a new keyframe is cut when the change set exceeds a thirty-second of the layer, with a minimum budget of 16 entries. Physics bodies allow up to a sixteenth, with a minimum of 32, because deltas omit the unchanged body shape. The minimum holds the 18 bodies of a full roster on the move: at 16, a 12 × 6 map (228 bodies) sent spectators the whole layer every tick. The higher body budget avoids full keyframes on consecutive ticks when several actors and props stay in motion (#1618). The sampled item-change workload is recorded with that comparison in 42.2.
- **Keyframes are sent when needed, not on a timer.** The socket is ordered and reliable, so the only frame a client misses is one the server skipped, and the server knows which. A session not yet delivered the current keyframe (on joining, after a skip, or when a new one is cut) is sent it in its next frame, together with that frame's changes. There is no periodic re-send of the kind an MPEG transport stream uses for receivers that tune in at any time. Keyframe numbers are unique in the process, so a client never applies a change set to a table from another view or room. Should one arrive anyway, the decoder keeps the last list it had and names the layer in `stale`.

Layers are independent of each other and of the per-tick part of the frame, so another slow-changing collection can become a layer without changing the mechanism. Fast-moving state belongs in the per-tick part. That includes future physics bodies while they move: the client interpolates and predicts from complete per-tick frames (25). Bodies at rest would suit a layer, which is the usual treatment of sleeping bodies.
