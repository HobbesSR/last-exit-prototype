# 16. Settled decisions and deferred work

## Settled and integrated

- Inventory: six slots, finite ammunition, icons, move/swap/merge, drops, one cell per slot. Implemented defaults are in [14](14-match-rules.md); the former five-slot/unlimited-ammo version is superseded.
- Multi-floor direction: eventually playable ramps, roofs and overlapping floors, with discrete collision planes. This is accepted direction, not an open yes/no question. Collision-plane transitions and navigation-mesh design remain future engineering work.
- Access points mean hunter fast travel. Transit stations, authored as core elements in the generation chain ([51.11](51.11-core-elements-and-playground.md)), are the current implementation.
- Contestants can fight one another. Bots initiate close-range fights after opening grace, and immediately retaliate. Contestant starts come from the generation chain's core start sites ([14](14-match-rules.md#live-chain-maps)); the street maze spread them over four nearby blocks rather than one cluster.
- Functional buildings have doors, roof concealment and guaranteed useful loot. Non-colliding depot silhouettes were removed. Automated browser checks open a door and walk inside.

## Deliberately deferred

Strategic bot reasoning about physical blockages is deferred by Corey's
[17.3](17.3-product-gameplay.md) entry 24. Local avoidance and ordinary physical
pushing may fail against an immovable blockage. Future strategies must build on
authorized observations and the separate planner/motor/solver boundaries
([22.6.4](22.6.4-dynamic-overlay.md)); current code must not assume that
dynamic blockages can never be resolved.

These are requirements for later milestones, not silently missing pieces of the
current proof of concept:

1. Presenter/caster controls for switching camera focus and identifying action.
2. Validated spectator patron commands that drop items for contestants; these must be a separate command type and replay event, never player input authority.
3. Enemy fade-out and last-seen indicators when an actor leaves sight.
4. Richer projectile and hazard physics beyond the current engine. Rigid-body physics already uses four substeps inside each 20 Hz tick ([29.2](29.2-physics-state-networking.md)); lab-only height ballistics and its live-promotion questions remain in [17.3](17.3-product-gameplay.md), entry 12.
5. Wedge-culling for server `lineClear` queries if profiling shows it matters; client visibility already uses the optimized sweep.
6. Persistent gladiator unlocks, contestant perks, card/sticker packs, pre-game cards, cosmetics, and a fair monetization model.
7. Unreliable transport. WebSocket runs over TCP, so one lost packet holds up every
   frame behind it — head-of-line blocking the receive buffer can only paper over by
   holding frames longer. WebRTC data channels (geckos.io, MIT) remove it, at the cost
   of signalling, NAT traversal and a second transport to operate. Deferred until
   measured, and the measurement now exists: `net.rttMs` reports what the server timed,
   and the buffer's `starved` and `snaps` counters report how often a frame arrived too
   late to draw. If starvation stays near zero on real connections, TCP is not the limit
   and this buys nothing. Take the numbers from a real network rather than loopback,
   where the stall rate is zero by construction.
8. Destructible cover, command-center interactions, hunter-triggered hazards, richer camera/sensor stations, audio, authentication, public deployment, and retention policies. Trap variety and single-server matchmaking are implemented as tracked in [13](13-accepted-features.md); richer variants and public infrastructure remain separate work.

F-01 micro generation is active under the user's September 19 direction; see
[20](20-micro-generation.md). Macro integration is the generation chain
([51](51-generation-chain.md)), which live rooms run
([22.2](22.2-map-generation.md#live-map-assembly)). Recursive execution of child-region trees
remains incomplete ([20.5](20.5-tools-and-next-boundaries.md#next-boundaries)).

Deferred within map generation, by Corey's answers in [17](17-open-questions.md):
- **Macro geometry prescriptions** (walls, fences): taken out of the library on
  2026-09-28, to "add them back in" later. When they return, a fence is
  passable because hunters can break it. How validation reports routes that
  need a fence broken is decided then.
- **An impassable directive** to builders: at most an architectural suggestion,
  "if at all" (2026-09-28). On 2026-10-08 the suggestion was accepted as a
  not-passable hint with no obligation (52); a *requirement* stays out. On 2026-12-12 Corey
  proposed a map-wide barrier line for contestants, and on 2026-12-13 confirmed macro must
  guarantee the seal so it can prove the crossing is the only one, by a placement relation and a
  guaranteed-impassable perimeter type derived in the brief, not authored on tiles. That is an
  explicit, narrow exception to this rule, to be built under #1825
  ([52](52-map-primitives-and-library.md#barrier-line-direction-2026-12-13)).
- **Ceilings and sealed runs**, from macro or between a region's children:
  "we'll add that in later if we need it, let's keep in simple" (2026-09-29).
  Obligations are passability only.
- **Loot as a macro concern:** "that can be added in later" (2026-09-28).
  Regions place loot.
- **Loot novelty:** a second loot dimension beside tier, for items that are mechanically
  novel rather than stronger, weighted only by distance from the map's horizontal centre
  line. Leave room for it, but it waits until the "bread and butter" loot set has been
  authored ([17.8](17.8-loot-rework.md), #1431).
- **Exit stages 6.2 and 6.3:** the circular exit room with a sliding arc door, and the powering
  station at its back ([17.8](17.8-loot-rework.md#answers-corey-2026-11-28) LR11). Stage 6.1's three
  single-slot exits are the shipped form (#1538). Corey, 2026-12-03: "6.2 could probably actually
  wait a bit" ([#1431](/corey/astra_test/issues/1431#issuecomment-22513)). Until the powering station,
  escape and the spent charge happen together, so exit stealing (LR11, [18](18-bot-intelligence.md)
  B-05) cannot occur. #1431 closed on 2026-12-13 with both stages deferred here.
- **Ground layers:** a deferred engine capability. Builders will replace what the ground is,
  separately from laying passable decals, in a stack of layers that avoids drawing gross ground
  changes over actual ground where that saves rendering cost. No bespoke placeholder tag exists;
  a region may be plain (Corey, 2026-10-04; [verbatim capture, as history](archive/2026-12-10-settled-captures/17.2.7-zone-plans.md#placeholder-regions-and-new-types-2026-10-04-s4-169)).
- **Primitive sets:** what declarations become physically in each part of the
  map ([52](52-map-primitives-and-library.md)).
- **Zone-driven hazards,** and builders with no region to attach to
  (map-boundary treatment).
- **Special access policies** such as locked doors on required routes
  (17, September 22: "parameter passing we can defer"). The `warp` core element
  now supplies authored transit in the live checkpoint (17, 52, 54).
- **Until the chain works top to bottom with core elements** (17 M18, M21 to
  M23 and M25, 2026-10-02):
  - reworking authoring, and specially recognized region types (M18)
  - squeezes required from macro (M21)
  - elements with mechanics other than core elements, such as traps, sensors
    and turrets, and how builders incorporate them, including spacing rules
    that reach across regions (M22)
  - how to reason about locked doors (M23)
  - what an `open` region may hold. For now it is pure open cells (M25)
- **The connectivity skeleton** (#883, [42.42](42.42-connectivity-skeleton-experiment.md)):
  off by default, until after the Foundation Pass (2026-11-09: "Since it's not clearly helping
  our goals, perhaps it is appropriate to defer it after the foundation pass after all"). What a
  forced seam guarantees, and route width, are #910's.

Playable
elevation (2½D), overlapping floors and finished art remain incomplete under F-04.
Multi-floor direction is accepted; collision-plane transitions and navigation-mesh
design remain future engineering work.

Known prototype limitations, kept explicit rather than hidden: possible crowding and accidental
crossfire, occasional crowded-drop fallback at the original position, and the
potential-state trust model described in [24](24-networking-privacy.md). No public
deployment or accounts exist; see [28](28-operational-limits.md).
