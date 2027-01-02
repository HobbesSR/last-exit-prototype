# 14. Match rules and implemented defaults

Every number here is a tuning default, not a design constant.

The default [`content-27`](../shared/config/content/content-27.json) adds [timed turrets](#traps),
[hazard and crowd avoidance](18-bot-intelligence.md), and [station lights, Ice coolant and Brawler limits](14.2-gladiator-overhaul.md) (#2261).
Its parent [`content-26`](../shared/config/content/content-26.json) adds [escape goals for bots](18-bot-intelligence.md#escaping-the-hazard-wall-2251),
[early weapons and high-tier stars](14.1-equipment-and-loot.md#opening-searches-and-starred-cases),
[two-card drafts](14.2-gladiator-overhaul.md#deaths-and-drafts) and [contact webs](#traps).
Its parent [`content-25`](../shared/config/content/content-25.json) adds proximity-triggered jets, leading turrets, directional cameras and
the [Ice hunter's freeze and shatter](14.2-gladiator-overhaul.md#pursuit) (#2248). Its parent `content-24` (Corey, 2026-12-30:
"I want all preview content merged and live", "including the gladiator kits") adopts
`content-gladiators-1`, the [four pursuit kits](14.2-gladiator-overhaul.md) with 15 contestants and three gladiators (#2223), and
`content-mine-fuse-1`'s [mine fuse](#mine-fuse) (#2228) over `content-23`. Sections here that name Warden, Specter or Striker
describe the kits of `content-23` and older. `content-23` (#2215, Corey 2026-12-27) adopts `content-bleed-3`'s longer bleed
([14.1](14.1-equipment-and-loot.md)) over `content-22` (#2037), which derives gladiator route clearance from the physics body
and configured margin. It inherits tier-zero bandages and loose ammunition from
`content-21` (#1986), which adopted them from the retired experiment `content-common-tier-1`.
`content-20` (#1788, Corey 2026-12-13) adopted manual tool pickup (#1741, [14.1](14.1-equipment-and-loot.md)) and the explosive barrel's rules (#1739, [20.8](20.8-placeables.md)) over `content-19`. Since `types-72` (#1656) `depot`, `plant`, `checkpoint` and `compound` place the barrels. `content-19` (#1625) adopted the 2026-12-05 playtest changes over `content-18`: match and hazard timing by map size, bleed draining 15% with a fixed 2 HP floor, manual firearm pickup, automatic reload on firing an empty weapon, death blood for both roles, and gladiator investigation of fresh blood. `content-18` (#1590: stage 8's tools, adopted whole from `content-tools-5` over `content-17`; #1602 removed the ordinary `shield` consumable altogether), `content-17` (#1558: stage 7's bleed with its blood, the bandage, the channelled health kit and burn, adopted from `content-bleed-1` over `content-16`), `content-16` (#1538: battery charging and escape by a 3 s channel, and a list of one-slot exits, over `content-15`), and `content-15` (#1531, adopting `content-weapons-1`'s weapon tiers and tiering medkit 1 and battery 3 over `content-14`'s dedicated tool slot, reloading and ammo catalogue items) remain selectable under `last-exit-0.12-physics` rules: the physics engine, described in the
sections below. These choices adopt the existing opt-in sets `content-auto-reload-1` (#1615), `content-bleed-2` (#1620), `content-match-timing-1` (#1613), `content-manual-weapon-pickup-1` (#1607), `content-death-blood-1` (#1621) and `content-blood-search-1` (#1633) over `content-18`. Every physics match carries that one rules version (#921) and requires
`actorPhysics`, `itemInstances`, `worldPhysics`, `hook` (`kits.hook`) and `dynamicNavigation: true`
(#976). Every match runs on the physics engine: #920 retired the legacy mover, its rules version
`last-exit-0.7` and contents 1 to 5 (recordings below schema 10 were retired by [#953](26-recording-contract.md#versioning-and-compatibility)).
Numbers outside the physics sections are shared by every shipped set unless a physics section says otherwise. When one
changes, it must stay named in code and updated here in the same change.
Accepted-but-unimplemented changes live in [13](13-accepted-features.md).

| Child | Load for |
| --- | --- |
| [14.1](14.1-equipment-and-loot.md) | Items and loot: the contestant tools (grappling hook, shield projector, stun pulse, dash, throwables), inventory drag and drop, item instances, weapon quality and tiers, bleed and healing loot, loot tables, containers and reloading |
| [14.2](14.2-gladiator-overhaul.md) | The default's four kits, death drafts, station actions, variable respawn, wall impacts and hunter hazard rules (#2223 and #1973). |

## Capacities and the objective

Contestants must charge a battery before escaping through an exit. Each exit has one slot (`exitSlots`, #1538), and the match ends once every exit is spent. A live map has three exits, all in the departure region (#1538). A spent exit is drawn as used, and the HUD counts a battery in whole charges and shows the player's own channel as it fills ([29.4](29.4-drawing.md#exits-and-channels)). The content set gives each map size its [match duration](#tick-pacing-and-match-completion), and the HUD displays it ([22.7](22.7-content-and-presentation.md#presentation-descriptor)).

The default match contains 15 contestant slots, three gladiator slots, one slot per exit, a seeded generated map, and bot occupants for unclaimed player slots. A connection is a viewer until it explicitly claims a contestant or gladiator slot. Spectators consume no slot, start no recording, and have no input authority.

`content-6`, the first physics set (#523) and the default until #865, states whole what the legacy
mover's sets had arrived at. Its roster appends BLAZE (Striker) after IRONCLAD (Warden) and VESPER
(Specter), F-11 (`content-2`). Bots plan over free-space tiles, contestants from what they know
([22.6](22.6-hierarchical-navigation.md), #424, `content-3`). Each bot's repath is spread over several
ticks while it walks its current route, so a bot turns a corner early only within the 2-unit margin the
planner keeps beyond its body (`replanning: 'sliced'` history, #470, `content-4`). And a contestant that learns of
a door or ground near itself or on the next stretch of its route searches round the change at once and
keeps the rest of its route, rather than walking on until its next sliced repath (`replanning: 'repair'` history,
`content-5`). #920 retired those five sets with the legacy mover, and #948 retired the `navigation`
and `replanning` selectors once tile navigation with sliced replanning and local repair became
unconditional across every match. The chain's departure region supplies
each hunter's initial spawn; transit stations are separate redeployment and fast-travel sites. The name
and one-of-each-kit roster are tuning choices. Each selection returns an independent deeply frozen copy,
and unknown or retired content IDs are rejected.

`content-6` adds the Hook kit, so its lobby offers it alongside Warden, Specter and Striker, while the
default roster's gladiators keep their kits. It was built from the experimental stage sets `content-physics-2` to `-8` ([42.12](archive/2026-11-27-pre-flip-evidence/42.12-physics-p2.md) to
[42.19](archive/2026-11-27-pre-flip-evidence/42.19-physics-p8.md)), which #921 retired, and differed from the last in two values that real maps
need and the lab's small scenes did not: ground capacity 65,536 (a 36x18 map has 8,608 items; a synthetic 72x36 measured in
[42.22](archive/2026-11-27-pre-flip-evidence/42.22-tick-cost-attribution.md) has about 31,000. It was 16,384 while physics stopped at 36x18; no
map that could start then reaches either) and `worldPhysics.dropReserve` 48, the dynamic-body
slots that ordinary map items leave free so a player's drop can be admitted, since the game keeps the
inventory of a drop it cannot admit. Items past the budget stay logical and pickable, as the overflow rule
allows; the field defaults to 0, so no other content set changes (`tests/physics-drop-reserve.test.js`). P9
added it when a 12x6 map's ground items filled the world's then 128 dynamic-body slots at tick 0 (the retired
[42.20](archive/2026-12-10-evidence/42.20-physics-p9.md)).
Tuning is as it was in the experimental
profiles. **Human feel review (2026-10-28, Corey):** after the physics lab review the feel was judged solid
("All the physics feel good. Some mechanics need tuning I think, but the system feels solid") and accepted for
the live game as it stands ("Everything could go into the live game as is with the current tuning ... Tuning is
later."). The shipped values are therefore the experimental profiles' values, including the hook's 140-tick
cooldown, and nothing here was rebalanced for the switch.

`content-7` (#682, #865; the default until #1303) is `content-6` with gladiator bots planning trips across
regions over the portal graph (`hunterPlanning: 'portals'`, 22.6). When its goal is in another region, a
gladiator takes the regions to cross from the portal graph, costing each crossing by its straight-line
length, and searches tiles only as far as the crossing after the next one. Once its goal is in its own
region or the next, it searches the whole way, as before. A leg that finds no way through is dropped: the
gladiator then plans straight for its goal until the goal changes region. On a map without a portal graph it
plans as `content-6` does. Its goals, numbers and roster are `content-6`'s.

<a id="heard-gunfire"></a>

**Heard gunfire.** `content-8` (#684, selectable) is `content-7` with gunfire heard
(`hearing`, 17.3 #26). When a contestant fires a weapon, every other active player, of either role, within
that weapon's hearing range of the shooter hears it: they learn the centre of the 192-unit discovery cell the
shooter stood in (never the shooter), which fades 4 seconds (80 ticks) later. Range is plain distance;
walls and roofs do not muffle it. Another shot from the same cell refreshes that cue rather than adding one.
Gladiators' melee, skills and rail are silent, and so is a weapon without a range. Hearing draws no random
number and takes no id, so it changes nothing else in a match. The ranges are pistol 8,000, rifle 10,000 and
scattergun 12,000: deliberately detuned placeholders, far beyond what a tuned game would allow, so gladiators
hear shots on today's maps (17.3 #26; measured in [42.22](archive/2026-11-27-pre-flip-evidence/42.22-tick-cost-attribution.md#heard-gunfire)).
They live in content, one place, so retuning is a content change. Under `content-8` bots do not act on
what they hear.

`content-9` (#685, selectable) is `content-8` with bots acting on what they hear, by temperament
(`hearingResponse: 'temperament'`, 17.3 #26). A cue fades long before a bot could cross the map to it, so a
bot remembers where it last heard a shot, its *lead*: the nearest spot in that cell it could stand on. A gladiator
judges that from the whole map. A contestant judges from what it knows: the centre of a cell it has not discovered,
otherwise a spot clear of the cell's static geometry (15, 22.6.2). A newer
shot replaces the lead. The bot drops it on coming within 400 units, after 10 seconds without getting closer,
when it finds no way there, or after 60 seconds.
- **Gladiators**, seeing no contestant, go to their lead before falling back on their station.
- **Opportunistic contestants** (the third that may start fights) go to their lead when they know of nothing
  they need, instead of exploring.
- **The other contestants** explore away from gunfire: no frontier cell within 900 units of a shot they can
  still hear is chosen, and a cell they were heading for is set aside while it is.

Bots read only the cues they heard, never the shooter (15). The distances and times are placeholders.

The proposed [nearby hearing trial](15-information-rules.md#proposed-nearby-sounds) uses actual walking
rhythm for footsteps ([13](13-accepted-features.md) F-30). #2265 tracks playback and the remaining decisions.

<a id="transit"></a>

**Transit.** A gladiator within 70 units of a transit station, with its rail cooldown spent, transits by
interacting: to the next station ahead of it, or the first ahead of the wall (`x > hazardX + TILE`) if none is
past it. The rail effect marks departure and landing, and the cooldown is 180 ticks. A landing the physics world
cannot place is refused with no effect and no cooldown. `content-10` (#692, selectable) is `content-9` with
selectable transit (`transit: 'selectable'`, 12): the `transit` input names any other station ahead of the wall,
and an unknown, behind-the-wall or current station is refused the same way. Under any content, `transitTime`
sets how long a transit takes, `base + perUnit` × the distance in ticks, rounded. Unset or zero, transit is
instant, and `content-10` sets both to 0. Above zero the gladiator has `status: 'transit'` until it lands: out of
the world, unhittable and unable to act. It lands at the start of its arrival tick, waiting a tick at a time while
its landing can't be placed, and the cooldown starts there (17.3 #26). The wall is checked on departure only: a
gladiator whose destination the wall passes during the trip still lands there, inside the hazard (an
assumption for the [timed experiment](14.2-gladiator-overhaul.md#recovery-travel-and-return),
which requires the player to choose and confirm).

<a id="gladiator-bots"></a>

**Gladiator bots.** `content-11` (#683, selectable) is `content-10` with gladiator bots hunting by sweeping
(`hunting: 'sweep'`, 17.3 #26). A gladiator that sees no contestant and holds no lead sweeps regions instead of
heading for a station. It picks the region, among those whose centre is at least 600 units ahead of the wall and
not swept in the last 90 seconds, that is nearest once each unit ahead of the wall counts half a unit against it,
and leaves out regions another gladiator is sweeping. It heads for a standable spot near the region's centre, and the
region counts as swept on coming within 400 units of it, after 10 seconds without moving a tile, or when no way
there is found. On a map without regions it heads for a station as before.

Toward a lead or a sweep, never a contestant in sight, a gladiator also weighs transit. It compares walking straight
to its goal at full speed with walking to a station ahead of the wall, transiting to the station nearest the goal,
and walking on. A transit costs its travel time plus 3 seconds. A station counts only if the rail cooldown will be
spent by the time the gladiator gets there. When transit is quicker the gladiator heads for that station and, in
reach, sends the destination with the `transit` input. Distances, times and weights are placeholders.

`content-12` (#681; the default since #1303, Corey 2026-11-23) is `content-11` with front-estimated coarse sweeping, repulsion between targetless
gladiators, charging station investigation, and exit goalkeeping (`hunting: 'front'`, 17.3 #26). Before any evidence
suggests a contestant is further right, a gladiator with no contestant seen and no gunfire lead targets an estimated
contestant front advancing from the entry toward the westmost free exit at 4 units per tick (clamped ahead of the wall) in the
vertical middle (`height / 2`), estimating where the front will advance during travel to intercept contestants rather
than chasing where they were and penalizing regions behind the front. When a power cell finishes charging at a charging
station ahead of the wall, gladiators treat it as evidence that contestants are possibly near that charging station and
head there to investigate (using transit when quicker), resuming normal sweeping once checked or after 60 seconds. Once
evidence suggests at least one contestant is further right — a sighted or revealed contestant or a heard gunfire cue more
than 1,600 units east of the estimated front (or within 400 units of that exit), a spent exit, or
the estimated front itself reaching within 400 units of that exit — targetless gladiators goalkeep every free exit
(#1538, B-03). They patrol regions within 2,400 units of any free exit, each region scored against the free exit nearest
it, and revisit one once all are swept. With no region left, a gladiator stands at the free exit it is nearest, counting the
same repulsion from targetless teammates, so goalkeepers spread over the exits. Gladiators keep full information (15),
so they read the live exit slots. Charging a cell is not a goalkeeping trigger. Sweep targets are
invalidated and dropped when the hazard wall advances past them, when goalkeeping latches while the target is far from
every free exit, when an uninspected charging station lead appears, or when the front advances far past the target. While
sweeping toward the front, a gladiator prefers regions at least 2,400 units away so each sweep leg is a real trip where
transit can pay off, falling back to closer or earlier-swept regions only when none is left. Candidate regions are
scored by horizontal distance from the anchor (× 2.0), vertical distance from the anchor (× 1.0), distance from the
gladiator (× 0.08), and a linear repulsion penalty (up to 2,400 units within 3,600 units) from both the positions and
sweep targets of other gladiators that currently have no target. Gladiators that have a concrete target (a seen
contestant, a gunfire lead, or an active charger investigation) neither repel nor are repelled by teammates. Distances,
speeds and weights are placeholders.

The power-cell objective supplements limited escape capacity; three extraction slots remain a baseline tuning default. Contestant equipment changes do not remove gladiator kits or kill-based progression. The [match clock](#tick-pacing-and-match-completion) gives contestants time to explore and fight on their way to an exit.

## Physical world profile (#445)

Every match requires `worldPhysics` and `itemInstances` (#976), adding physical world items to
the character rules below with L0 item ownership. These rules are part of the shipped default since `content-6` (#523).

Provisional authored tuning, independent of item art/quality:

| Profile | Shape | Mass | Linear/angular damping | Other |
| --- | --- | ---: | --- | --- |
| Ordinary ground loot | Circle radius 6 | 0.2 | 5 / 5 per second | Initial outward drop speed 60; zero friction/restitution |
| Inert crate | Rotating box half extents 24 by 12 | 2 | 2 / 2 per second | Friction 0.4; zero restitution |

`GameMap.physicsProps` lists unique `crate` and `explosive-barrel` placements. Region builders
place the barrels (since `types-72`, [20.8](20.8-placeables.md)) and bound their count by region
area, so the map sets no fixed count: a hand-authored cap of 64 refused every room above 12 × 6
once barrels were adopted, at 73 to 85 barrels a map. There is no art inference. Circumscribed
placement must clear world geometry and other props. Actors push crates; ordinary contact has
no damage, destruction, chain reaction, or sight occlusion. Their navigation
integration is P8. Loot collides only with static world geometry, never actors,
solid props or other loot, and never blocks placement or gate closing. Sleep
retains normal pickup and visibility authorization. Floor regions use P2's
priority then lexical-ID/centre convention; optional `drag` in [0,1] scales loot
and crate damping, with 1 on uncovered floor. Zero drag permits prolonged sliding.

The adapter admits at most 128 total dynamic bodies, including at most 27 actors.
Missing roster actors reserve body slots for respawn. Optional drops and E swaps
preflight the whole body batch; failed admission retains inventory and the item
counter. A swap may reuse the incoming pickup's slot; the committing batch reserves its
slots before older logical overflow is retried. Mandatory death loot keeps
its exact logical instance and charge when capacity or placement prevents a body;
it stays recoverable and is reconsidered in lexical item-ID order at subsequent
boundaries. Ground instances have at most one body; carried instances have none.
Pickup removes attached joints. Existing pickup reach and self-drop cooldown apply.

Mine damage retains its existing radius/cover/shield rules. Independently, each
visible-to-blast dynamic body receives outward impulse `300 * (1-distance/radius)`
inside the blast radius, tested against the same static `lineClear` cover used
by damage. The zero-distance direction is +X. Crates do not provide blast cover.
Targets use stable body-ID order. Post-solve impulses apply at the next tick;
per-body/generation pending impulses combine and clamp at 600 for actors, 300 for
other bodies. Solver speed limits still apply after mass conversion. Removing or
relocating a body invalidates its queued generation. These are implementation
assumptions for experimental review, not new user balance answers.

## Dynamic navigation (#448), the shipped default since #523

Every match requires `dynamicNavigation: true` (#976), extending the hook profile with physical
drops, character footprints and the default planner's local repair (shipped since `content-6`). Historical
archives and the frozen fixture retain their recorded behavior. The bounds below were written as
implementation assumptions for review and are the shipped values, accepted as they stand
with tuning deferred.
The local `/dev/physics` lab ([29.2](29.2-physics-state-networking.md#developer-physics-lab)) copies and pins
`content-6` at each reset. Its scenes stage characters, props, the hook, the
squish shell and the jelly; they introduce no match rules. Ballistics (P7), the loot
overhaul (L1/L2) and jelly/squish stay outside the default.

Bots avoid currently visible active actors and solid props within 192 units,
regardless of sleep. Loot remains a sensor. A temporary local route rejoins at
most 256 units ahead; it never moves an actor directly or edits static meshes.
At most eight nearby blockers supply individual detour corners. A contestant
can also pass the outside of a group ([22.6.4](22.6.4-dynamic-overlay.md)).
Every observed blocker still judges every segment. Search admits at most 192 edges per attempt and
1,536 per room tick, with new attempts staggered across four ticks. Cached next
legs are checked against fresh observations. When the local visibility graph
fails to reach its goal (for example when the goal lies inside an actor's
clearance or across off-cadence ticks) and the bot has been impeded for at least
2 ticks, it tries two short lateral pass
candidates around the nearest blocking actor (preferring travel-relative right,
then left) with room to continue past it; a clear side is held in per-bot state
across off-cadence ticks until past the blocker or a 40-tick (2 s) timeout
(#1568, #1517). Where neither lateral pass fits, after 12 actor-blocked ticks
(0.6 s) without progress (excluding actors stationary by design, such as a bot
channelling or queued at the same charger or free exit), the higher-ranked actor
in the shared lexical order retreats along its bounded history of recent own
surveyed positions (at most 24 points spaced at least 16 units apart) to the
nearest pullout off the travel line and waits until the blocker passes or a
90-tick (4.5 s) timeout; if a blocked retreat persists for 60 ticks (3 s), a
non-yielder also tries retreating so multi-actor queues in a single-file choke
can clear. When every retreat is blocked or a retreat fills mid-retreat, the
detour surfaces the choke to the route owner, which searches for an existing
alternate surveyed route around the blocker for 60 ticks (3 s) and keeps the
existing route intact if none exists so an immovable queue still waits. All pass and choke-retreat clearance checks count against the same
192-per-bot and 1,536-per-tick edge budgets and enforce observed bodies,
surveyed ground and remembered doors. A failed/deferred local route
advances along the existing leg toward the first observed actor, stopping with
a 2-unit margin (14 bounded prefix bisections). It does not stop at observation
range. Solid props remain pushable through the existing bounded motor and
solver when a detour is unavailable; an immovable contact can still queue.
Queued bots without a visible enemy retain their heading. Strategic blockage
clearing is deferred by [17.3](17.3-product-gameplay.md) entry 24. See
[22.6.4](22.6.4-dynamic-overlay.md) for the extension boundaries.

Optional physical drops additionally avoid active actors and rotated solid props
at placement. Impossible optional drops preserve inventory and IDs. Mandatory
logical fallback remains pickable, with body admission retried at later boundaries
after clearance. This placement rule does not turn loot into a solid blocker.
Existing bounded actor placement, respawn deferral, exact developer-teleport
refusal, transit preflight and occupied gate-close refusal remain in force.

## Character profile (#439)

Every match requires `actorPhysics` (#976), giving the physics engine the character profile below
(shipped since `content-6`; #976 removed the unprofiled P1 fallback). The values are provisional, accepted as they
stand with tuning deferred.

| Role | Nominal head radius | Movement radius | Retained combat radius |
| --- | ---: | ---: | ---: |
| Contestant | 14.109375 | 11.2875 | 12 |
| Gladiator | 20.3125 | 16.25 | 23 |

A content set states each role's head and body. The other sizes derive from the body (`roleSizes`,
`shared/config/body.ts`, #1982) unless the set keeps them in `legacy`. The default retains the
combat radii above, shot contact 15 and 26, and contestant navigation clearance 14.
Gladiator clearance is the movement radius plus the [scale margin](52-map-primitives-and-library.md#units-and-scale)
(18.65 today). Earlier sets retain 25 (#2037).

Nominal head circles are measured from contestant.svg (21 at display scale
43/64) and warden.svg (25 at 65/80), without outline or equipment protrusions.
Bodies use 0.8 of those radii. Combat retains its existing attack-specific
allowances: projectile contact remains 15/26, including the legacy allowance
beyond the nominal combat radius. Neither movement nor art changes hit queries.

Both roles and teammates have rotation-locked equal-mass bodies (mass 1), zero
contact friction and restitution. Acceleration and braking start at 3,600 world
units/second squared. External impulses are capped per event at magnitude 600;
total body speed is capped at 600 units/second and also at the adapter's smaller
radius-dependent safety limit. Motor recovery changes velocity by bounded effort
rather than discarding external velocity. `MOVEMENT_SPEED` in `shared/movement.ts` owns
movement speed modifiers. Floor modifiers and placement behavior follow [29.1](29.1-physics-design.md).
Global navigation retains authored clearance and portal guarantees, while the
local dynamic overlay uses observed physical bodies; see
[22.6.4](22.6.4-dynamic-overlay.md). A conservative route check may reject a
route that a narrower physical body can traverse. Physics is already required
in every match; production capacity qualification remains open (F-14).

## Interaction reaches

A content set states its reaches in `reaches` and its respawn rules in `respawn` (#1982). Every shipped set states the
values the code held, measured between centres (`basis: "centre"`): gate 85, extraction 65, charge 70, pickup 45,
transit 70, container 60, melee 86, warden 130, specter 450 and stun pulse 30; respawn keeps 400 units from the wall
and hazards, 1,000 from active contestants, and a 25-unit station clearance. Under `basis: "edge"` a reach is the
gap between bodies: a check adds the actor's hurt radius, and the target's where the target is an actor; a trap's
range adds only its target's radius. Corey chose edge measurement for bigger bodies ([17.3](17.3-product-gameplay.md)
item 28); the body-scale set will use it. `reachLimit` (`shared/config/reach.ts`) and the core's `reach_limit` hold
the rule, and bots use the same limits as the core. All values are placeholders.

## Power cells

Each cell occupies one ordinary equipment slot and never stacks; carrying several costs several slots. Keys remain separate. A battery holds whole charges, up to its capacity (one, two or three charges in the default catalogue, [14.1](14.1-equipment-and-loot.md), #1585). Charging and escaping are channels (F-22, #1538): press E in reach, then hold still for `channelTicks` (60, three seconds). Moving, including being pushed, leaving reach or a stun interrupts a channel and loses its progress; damage does not. A completed channel at a charger adds one charge. One at an exit spends one charge, from the carried battery with the fewest charges, and escapes. A channel at an exit stops as soon as another contestant spends that exit's slot. E picks the nearest exit in reach with a free slot. Stations can charge multiple contestants. Elimination drops the battery with its charges. The [hazard experiment](#authored-hazards-1936) protects the channel at every charger, including extra ones.

## Equipment and inventory

Default content has four ordinary slots and an empty dedicated tool slot, inheriting `content-13`'s layout from #1462. Older six-slot sets (`content-6` through `content-12`) remain selectable. The number keys and slot buttons select equipment, and fire/use activates ordinary items. Items use icons with numeric ammo, stack or charge badges, tooltips and accessible names. Press M to select the current item for rearrangement. Choose an ordinary destination with a number key or slot button. Matching medkit stacks combine up to three and other items swap. Medkits restore 40 HP. Each cell takes one ordinary slot and never stacks.

Tools, inventory controls, item instances, weapon quality, bleed and healing loot, loot tables, containers and reloading are in [14.1](14.1-equipment-and-loot.md). Landing anchors for the moved sections:

- <a id="grappling-hook-1582"></a>[Grappling hook (#1582)](14.1-equipment-and-loot.md#grappling-hook-1582)
- <a id="shield-projector-1585"></a>[Shield projector (#1585)](14.1-equipment-and-loot.md#shield-projector-1585)
- <a id="stun-pulse-1586"></a>[Stun pulse (#1586)](14.1-equipment-and-loot.md#stun-pulse-1586)
- <a id="contestant-dash-1587"></a>[Contestant dash (#1587)](14.1-equipment-and-loot.md#contestant-dash-1587)
- <a id="contestant-throwables-1588"></a>[Contestant throwables (#1588)](14.1-equipment-and-loot.md#contestant-throwables-1588)
- <a id="inventory-controls"></a>[Inventory controls](14.1-equipment-and-loot.md#inventory-controls)
- <a id="item-instances-l0-442"></a>[Item instances (L0, #442)](14.1-equipment-and-loot.md#item-instances-l0-442)
- <a id="weapon-quality-l1-443-retired-1427"></a>[Weapon quality (L1, #443; retired #1427)](14.1-equipment-and-loot.md#weapon-quality-l1-443-retired-1427)
- <a id="bleed-and-healing-loot-1558"></a>[Bleed and healing loot (#1558)](14.1-equipment-and-loot.md#bleed-and-healing-loot-1558)
- <a id="loot-tables-1466"></a>[Loot tables (#1466)](14.1-equipment-and-loot.md#loot-tables-1466)
- <a id="containers-1468"></a>[Containers (#1468)](14.1-equipment-and-loot.md#containers-1468)
- <a id="reloading-l2-444-default-since-content-14-1487--1463-content-ammo-1-retired-1427"></a><a id="reloading"></a>[Reloading (L2, #444; default since `content-14`, #1487 / #1463; `content-ammo-1` retired #1427)](14.1-equipment-and-loot.md#reloading-l2-444-default-since-content-14-1487--1463-content-ammo-1-retired-1427)

## Traps

For the hunter exclusions, in the default since `content-24`, see
[14.2](14.2-gladiator-overhaul.md#contact-and-hazards).

- **Mines** trip once on actual movement above 0.5 units within 65. A blast reaches 120 and deals 45 damage.
- **Turrets** start rising on sight of an eligible contestant within 650. The gun takes 10 ticks (0.5 s) to
  deploy before it can aim or fire. Losing the last target stops tracking and starts a 20-tick (1 s) hold.
  The gun then lowers over 10 ticks. Reacquiring during the hold allows immediate tracking on a raised gun.
  Reacquiring partway down reverses the stroke, taking one tick to recover each tick of descent.
  Each shot deals 12 damage. The 35-tick shot cooldown continues throughout. The turret leads a moving
  runner, aiming directly if the intercept would be behind cover or beyond 30 ticks of flight at 24 units
  per tick. Earlier content through `content-26` has an instant mount.
- **Flame jets** wait until an eligible runner is visible inside the 240-unit, roughly 74° cone. The jet then commits
  to 10 ticks of warning and 40 of flame even if the runner leaves. It deals 6 damage on ignition and every five ticks
  thereafter to exposed targets in the cone. After 80 ticks of rest it can trigger again. Cover clips both the tell
  and the fire. Earlier sets use a 160-tick clock with 40 ticks each of warning and fire, and turrets aim directly.
- **Spiders** since `content-26` wake when a contestant's centre touches the mesh or crosses its side strand,
  including between solved substeps. The mesh multiplies ordinary walking speed by 0.65 once at tick start.
  The strand only alerts. A spider at home takes 10 ticks to crawl from its seam before it can move or hit.
  The first contact chooses the closest eligible runner to home. A retained target keeps priority until inactive or
  360 units from home. A grapple requires sight within 150 and deals 10 damage plus 30 ticks of movement
  slowdown on a 50-tick cooldown. Earlier sets acquire by sight within 240. See the
  [attachment and warning checks](reports/issue-2258/README.md).

<a id="mine-fuse"></a>**Mine fuse (#2228).** Corey, 2026-12-30: "if a contestant moves over a mine across its full diameter perfectly
at maximum default contestant speed, they should just barely miss being caught by the explosion."

- **Set.** Since `content-24`, the default gives the mine a `fuse` of 21 ticks (1.05 s), adopted from `content-mine-fuse-1`. In every set
  before them the mine blows at once.
- **Length.** The straight way across is the trigger's 65 units in and the blast's 120 out, 185 in all, at 9 units a tick without a boost.
  A step lands anywhere in the 9 units past the trigger's edge, so 20 ticks would catch about half the runners. 21 clears them all by 4 to
  13 units. Retune the fuse with those three numbers; `tests/mine-fuse.test.js` holds them together.
- **Rule.** The step that would have set the mine off lights it. Nothing puts it out or resets it, and the blast takes whoever is in
  range and sight when the fuse ends.
- **What it asks.** Straight across is the longest way out and turning back the shortest, so a mine catches those who slow down, stop, fight, or
  cannot run straight. Place mines where that happens.
- **Warning.** The mine lights up, a ring shows the blast's reach, and a disc fills the ring as the fuse burns
  ([11.2.6](11.2.6-effects.md)). It does not blink, and the game has no sound yet ([16](16-deferred.md)).

## Contestant PvP, bots, spawns and gladiator respawn

Contestants can damage each other with projectiles. Bots retaliate immediately; roughly one third have an opportunistic temperament and may initiate fights after 30 seconds within 180 units, expanding to 320 units after two minutes. They avoid shooting directly through a third contestant and seek collision-clear space away from hunters within 170 units while returning fire. Starts are spread by the arrival strategy across its region. No start gets a weapon or a cell, so both take searching (#1677). The former street map's four-block, 400-unit separation is not a promise of the chain map. These distances/times are provisional balance values.

Contestant bots search rather than know (15, #230). With no known cell, or no known charger for an uncharged cell, or no discovered exit with a free slot for a charged one (it heads for the nearest it has discovered, 15), a bot heads for the frontier of what it has seen: the unseen discovery cell next to a seen one that is nearest, with each unit of lead toward the exit worth half a unit of distance, and at least 300 units ahead of the wall. It keeps that target until the cell is discovered, and gives a frontier cell up for good when it cannot be routed to, when the bot has stood inside it for a sample (10 ticks) and still not seen it, or when it is not approached by 16 units within 6 seconds. A roof hides nothing from a bot, so it can see an indoor cell through a doorway or window and need not go in ([15](15-information-rules.md#covers)). An item it stops approaching the same way, such as one seen through a window, is set aside for 30 seconds. Live maps carry three chargers, one per band along the map (52, 55). A bot starts a channel at a charger or an exit only with no threat in sight: a gladiator, or a contestant that attacked it. A rival that is merely close is not a threat, since contestants share chargers. With a threat in sight, its E names a non-channel target (a nominated item or case, or a closed gate) or is not pressed, so walking into reach never starts a channel. Once clear it presses E again (#1538, B-04). It holds still through a channel it has started; with a threat in sight it finishes the channel and fires at the threat, since firing and aiming do not interrupt one (Corey, 2026-12-03, [17.8](17.8-loot-rework.md#stage-61-answers-corey-2026-12-03)). These are provisional tuning values. Gladiators killed during a live match wait 20 seconds, then return at a valid transit station ahead of the wall and at least 1,000 units from active contestants; if none is safe, redeployment waits. Earned upgrades are retained.

## Buildings, doors and windows

On a player's screen a closed roof conceals interior actors and loot, even through a window. The roof opens inside or near an opening, and what is in line of sight then shows. Bots ignore roofs ([15](15-information-rules.md#covers)). Inside, the roof disappears and ordinary wall/window/door sight applies to the outside world. Windows block movement and reaching for items; sight and bullets pass through. Doors can be opened and closed with E by either role, but cannot close onto an active body. These are provisional visibility semantics pending the batched review.

## Room creation

`POST /api/rooms` takes an optional `seed` and an optional `size`. With no seed
the room draws a random one from 1 to 2147483647 (#234), so general play varies;
a named seed reproduces a map, and the room's seed is in its recording. The
deploy dialog starts with a random seed, and `?seed=` still names one. `size` is
a zone size written `12x6`, `24x12` or `36x18`, the sizes a library is authored
for (55); the default is `24x12`, and any other value is refused with a 400 naming
the sizes. The lobby shows the room's size. A 12 × 6 zone plan is 17,280 by 8,640 world
units; each larger size is two and three times that in each direction, and the rounded edge adds a margin.
Corey chose 24 × 12 as the default on 2026-12-30: "let's just switch to the tuned map size as the default map size". It is the size
the [gladiator kits](12.1-gladiator-kits.md#balance-checks) and their 15 contestants are tuned for. The server's command line sets it
(`GAME_ZONE_SIZE`). Tests and tools that name no size keep 12 × 6, the quickest to build.
Matchmade rooms are always the default size with a random seed. The map is generated on a
worker thread, so other rooms keep running meanwhile (#253). The room exists, and
the request answers, at once (#258): players join its lobby while the map is
generated, which takes seconds at the larger sizes and tens of seconds for some
seeds (42), and the lobby says so. The owner's start, and a matchmade room's
countdown, wait for the map: a start pressed early happens when it is ready. A
36 × 18 room does not hold the tick budget alone (42).

## Matchmaking and lobby

Matchmaking only considers unstarted matchmade rooms on this server. It honors an available preferred role; otherwise it fills the role with the lower occupied fraction, with contestant as the tie-breaker. A 15-second countdown begins with the first join, then bots fill vacancies. Private rooms are excluded and remain owner-started. Before the start a joining player is placed in the role they asked for, or on the other side when that one is full of people, and in the lobby anyone may change role and kit while the side they want has a place; a full side is refused, never swapped (17.3 #14). Once a private match has started, a late join gets only the role it asked for. The deploy dialog lists rooms not yet started that are matchmade or named, with Join and, as Auto, matchmaking ([22.5](22.5-lobbies-and-matchmaking.md#lobby-browser)). Session-stored rotating resume credentials reclaim the same actor; owner credentials restore lobby/finish authority and never enter shared invite links.

## Tick pacing and match completion

The server advances the simulation at 20 Hz based on elapsed real time rather than trusting the operating-system timer interval. It can catch up a bounded number of ticks after a wake-up. Every simulated tick is offered to the bounded recorder; only the latest state in a catch-up batch is broadcast. Recording backpressure never pauses advancement.

Recording failures must not interrupt gameplay. Playback labels missing data,
and permanent failures notify viewers without ending the match.
[26](26-recording-contract.md) owns the queue limits, recovery, finalization and
compatibility contract.

The match finishes when every exit is spent, no active contestants remain, or the time limit expires. A started room with no connected players or spectators receives a 30-second reconnect grace, then ends and archives cleanly; abandoned playtests must not continue running bots and recording for the entire match. Active contestants left at time expiry become stranded. The exact numbers are tuning defaults and must stay named in code and docs when changed.

**Match and hazard timing.** The wall has its own close tick (#1627). Since `content-19`, default match limits follow map size and the wall closes 30 seconds before the limit.

| Map size | Match limit | Wall fully closed at |
| --- | --- | --- |
| 12x6 | 6:00 | 5:30 |
| 24x12 | 9:00 | 8:30 |
| 36x18 | 12:00 | 11:30 |
| Other sizes | 10:00 | 9:30 |

The wall starts moving after one minute and stops when fully closed. It continues dealing damage until the match ends. Bots use the current wall position for routing and keep their opportunistic fighting windows at 30 seconds and two minutes of elapsed match time.

A shorter custom match gives the wall at least half of the ticks after the opening grace to advance. If the hard limit falls within the grace period, the match ends while the wall is still at its starting position.

## Live chain maps

Live matches use `chain-live-18` (`map/live.ts`), with the [search-site rules](14.1-equipment-and-loot.md#opening-searches-and-starred-cases) on the authored chain library at
48 world units per cell, on the diamond zone plan (55). Since `chain-live-17` a room also asks for the
[rounded edge](55-zone-plans.md#rounded-edge), the [smooth tier field](14.1-equipment-and-loot.md#smooth-tier-field), region yards,
hazard sites and scene lighting ([22.3](22.3-server.md#region-playtests)), which the chain itself leaves off. A map is 37,824 by
18,912 at 24 × 12 and 18,912 by 9,408 at 12 × 6. Departure places three exits
(`exitCount` 3), each with one slot; the map lists them in `exits`, and `exit`
is the first, for readers that take one point (hunters' fallback start, static
drawing). Each exit carries a discovery beacon. Core sites supply contestant starts,
hunter starts, three chargers and six distributed transit stations (52, 54).
Missing, extra or obstructed required starts/exits fail explicitly. The adapter
also refuses absent charging or the wrong transit count; it supplies no corner
fallbacks. Stations retain their owning region IDs.

On open ground, cover and salvage lots, common loose supplies are ammunition
and bandages. The [catalogue and region rules](14.1-equipment-and-loot.md#loot-tables-1466)
assign both to tier 0 everywhere, including drops from containers (#1986).

Combat radii remain 12 for contestants and 23 for hunters; physics movement
bodies use the narrower [character profile](#character-profile-439).
The existing west-to-east wall scales its progress to the actual map width.
A 0.625-cell squeeze (30 units, 52) passes the contestant's 22.6-unit movement body
and holds the hunter's 32.5 ([#2004](/corey/astra_test/issues/2004), [17.3](17.3-product-gameplay.md) item 28).

Every loot value here is a placeholder, so that there is loot to play with: none is a requirement, and none is tuned or asserted by tests (Corey, 2026-11-05, archived as history in [17.2.11](archive/2026-12-10-settled-captures/17.2.11-navigation-structure-direction.md#loot-placement-is-a-placeholder)). Builders place loot containers and naked spawn points explicitly through `placeExplicitLoot` (`map/micro/loot.ts`). Each site names a tier schedule and labels. The game resolves `general` by position and uses fixed rows for `starter` and `common` (#2064). Builders' area quotas are scaled by `LOOT_DENSITY` (2, half of slice 3's 4× since `types-70`, #1531), a stand-in until #1483 sets an area-based rule of thumb ([17.8](17.8-loot-rework.md#slice-3-adoption-answers-1468-2026-12-01)). A naked spawn point is resolved to a ground item at generation by `rollLoot` (`shared/simulation/loot-tables.ts`), which `map/live.ts` calls; a rolled bandage lies as a bandage (`chain-live-6`, #1558). Cells start uncharged. A weapon roll sets its equipment quality from the selected definition's tier. The default chain still places barrels directly. Traps run on stored maps and in the preview below. Sensor and locked-door authoring are deferred ([16](16-deferred.md)).

Contestants start unarmed: `chain-live-8` retired the starter pistol that earlier
versions placed beside every start ([17.8](17.8-loot-rework.md#starter-pistols-retired-starter-tools-move-to-builders-corey-2026-12-07-1659), #1677).

From `chain-live-13`, contestants find tools through loot sites. Loose tool
rolls include the normal stack for a throwable. A recipe can explicitly
request the old kit ([20.3](20.3-builders-decomposition.md#starter-tools)).
The [search rules](17.8-loot-rework.md#searching-for-equipment-2211) say where
builders put them (#2211).

### Authored hazards (#1936)

`hazardSites` is on in every room and off by default in the map chain ([22.3](22.3-server.md#region-playtests),
[batch #2228](/corey/astra_test/issues/2228)). Builders propose barrels, mines,
flame jets, turrets, spiders and cameras on ground they know. They keep a hunter route
between entrances and hold every body and mine trigger off that route. A turret can
shoot across an aisle, a spider can chase a player along it and a jet can burn it.
[20.8](20.8-placeables.md#hazard-sites-1936) describes local siting.

**Placed with a purpose.** Corey, 2026-12-30: "Not necessarily like they are naturally part of the regions they're placed in, but
they're thematically devious to have been setup and also sensical. Like cameras on structures. Spiders around junk and ruins.
Flamethrowers pointed down chokes. Turrets covering open gaps."

| Kind | Offered at | Must cover |
| --- | --- | --- |
| Turret | Buildings, containers, barriers, sealed loads, machines, parked cars | At least 20% of the ground in its range |
| Flame jet | The side of a load, bank, machine, building or cover piece, firing along it | A passage at most 320 units wide, with no opening, for the jet's first 200 units. The last 40 of its reach may flare out |
| Mine | Debris, scrap, sheds, machines, loads, cover and beside loot cases | A gap at most 320 wide, or a case within 150 with nothing solid between |
| Spider | Junkyard, refuse, rubble and ruins only | Nothing more |
| Camera | An outer corner of a roofed building or container, within 130 of the way through | Nothing more |

- **Chokes and jets.** Corey, 2026-12-30: "flamethrowers cover through a choke but have a refractory period." So a jet may cover the only
  way through. It must rest, before its warning, for at least the time a contestant takes to run its whole reach twice.
  The shipped jet rests 4 s, waits for a target, warns for 0.5 s and burns for 2 s. A room whose jet rests less than the minimum gets no jets.
- **The mix.** Corey, 2026-12-30: "I'd prefer it to be more like 10%" (spiders). The whole map aims for three turrets, three mines
  and three jets to each spider. Whichever kind is furthest behind takes its best remaining site. Spiders stop at a tenth, rounded up.
  The other kinds can exceed their share once the rest run out. True chokes are scarce, so jets fall short of theirs and mines pass it.
  The three equal shares are provisional.
- **Cameras** face open ground. They spot contestants inside a 420-unit, roughly 36° cone with clear sight.
  On a new contact the cone flashes once for the detected contestant alone. After a flash,
  that camera needs 20 ticks (one second) and a fresh contact to flash again for that contestant.
  Other entrants get their own flashes immediately. Re-entering during the cooldown still refreshes
  the mark. A camera never queues a flash or repeats it for someone it keeps in view.
  Tracking keeps the contestant on the hunters' minimap for 65 ticks after
  the last sighting. Cover and active cloak prevent detection. Walking slowly or standing still offers
  no protection. Corey retired the base sneak action across all sets on 2026-12-31 (#2248).
  Earlier sets use a 180-unit radial sensor.
  Cameras come on top of the traps, and two are at least 360 apart.

The whole map resolves offers in seeded order ([M22](17.2.6-catalogue-questions.md)).
These are **initial placement** rules in world units.

- Keep at least **850** from every charger, including a plant's, every exit,
  hunter start and transit station. Increase that distance for longer attacks
  plus the possible 96-unit landing offset. Leave at least **2,500** around
  contestant starts. The match still checks respawn candidates against live
  contestants and danger.
- Give loot, searchable trunks' spill points and movable props 72 units from
  a barrel, 90 from a mine (its trigger's reserve, so a case can be reached from another side) or 120 from
  another trap. A camera needs none. Separate pairs by 192 if either is a barrel,
  two turrets by 800, any other two traps by 530, and a camera from a trap or barrel by 60.
- Use the [loot position selector](14.1-equipment-and-loot.md) with independent
  rolls. Higher mixes raise each chance and favour sustained fire and mines.
  These curves and separations are provisional. The number and kind of
  available sites depend on the neighbourhood.
- **Density.** Corey, 2026-12-30, having met no hazard in a playtest: "Definitely need to significantly bump up the hazard density."
  Small regions, scrap heaps and the rounded edge now offer sites, and the odds are higher. That is about three times as many
  ([42.100](42.100-region-playtests.md#hazard-density)). The clearances above did not change, and they keep hazards off
  a large part of the map.

[Map Lab](53.1.1-map-lab.md) shows why a position was admitted or rejected.
The props and four traps use the existing match mechanics.

## Hook profile (#446)

Every match requires a `hook` profile and `kits.hook` (#976), providing the selectable hook
gladiator kit alongside the existing roster and three kits.

Pinned provisional content: range 500 world units, swept tip speed 900 units/s,
maximum tension 6,000 force units, stiffness 120, damping 30, target shortening
240 units/s, total lifetime 60 ticks, cooldown 140 ticks, centre standoff 55,
target rope floor 35 (below the release standoff but outside both bodies),
and break separation 550. These are implementation assumptions for review,
not additional user balance answers. Actors keep P2's bounded steering motors;
the caster receives the opposite tether force. Contacts take precedence over
target length, so force-limited ropes may remain stretched.

The skill launches one present-state swept flight per caster. The first actor
blocks flight; only an active enemy may become a target. A hit is pending until
the next tick revalidates status, body generation, range and unobstructed reach.
Pulling releases at standoff, timeout, obstruction, endpoint removal or relocation.
Skill again cancels flight/pending/pull without resetting or bypassing cooldown.
The hook cooldown is `hook.cooldownTicks` and does not shorten with level, unlike
the other kits. Solid props, closed gates and see-through obstacles (fences,
windows) block the tip and tether alike, though shots pass the see-through ones.
No scenery/prop grabs, wrapping, damage, historical rewind or client hit claims.
