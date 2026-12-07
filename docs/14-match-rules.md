# 14. Match rules and implemented defaults

Every number here is a tuning default, not a design constant. The shipped default is
`content-19` (#1625), adopting the 2026-12-05 playtest changes over `content-18`: match and hazard timing by map size, bleed draining 15% with a fixed 2 HP floor, manual firearm pickup, automatic reload on firing an empty weapon, death blood for both roles, and gladiator investigation of fresh blood. `content-18` (#1590: stage 8's Q-slot tools, adopted whole from `content-tools-5` over `content-17`; #1602 removed the ordinary `shield` consumable altogether), `content-17` (#1558: stage 7's bleed with its blood, the bandage, the channelled health kit and burn, adopted from `content-bleed-1` over `content-16`), `content-16` (#1538: battery charging and escape by a 3 s channel, and a list of one-slot exits, over `content-15`), and `content-15` (#1531, adopting `content-weapons-1`'s weapon tiers and tiering medkit 1 and battery 3 over `content-14`'s dedicated tool slot, reloading and ammo catalogue items) remain selectable under `last-exit-0.12-physics` rules: the physics engine, described in the
sections below. These choices adopt the existing opt-in sets `content-auto-reload-1` (#1615), `content-bleed-2` (#1620), `content-match-timing-1` (#1613), `content-manual-weapon-pickup-1` (#1607), `content-death-blood-1` (#1621) and `content-blood-search-1` (#1633) over `content-18`. Every physics match carries that one rules version (#921) and requires
`actorPhysics`, `itemInstances`, `worldPhysics`, `hook` (`kits.hook`) and `dynamicNavigation: true`
(#976). Every match runs on the physics engine: #920 retired the legacy mover, its rules version
`last-exit-0.7` and contents 1 to 5 (recordings below schema 10 were retired by [#953](26-recording-contract.md#versioning-and-compatibility)).
Numbers outside the physics sections are shared by every shipped set unless a physics section says otherwise. When one
changes, it must stay named in code and updated here in the same change.
Accepted-but-unimplemented changes live in [13](13-accepted-features.md).

## Capacities and the objective

Contestants must charge a battery before escaping through an exit. Each exit has one slot (`exitSlots`, #1538), and the match ends once every exit is spent. A live map has three exits, all in the departure region (#1538). A spent exit is drawn as used, and the HUD counts a battery in whole charges and shows the player's own channel as it fills ([29.4](29.4-drawing.md#exits-and-channels)). The content set gives each map size its [match duration](#tick-pacing-and-match-completion), and the HUD displays it ([22.7](22.7-content-and-presentation.md#presentation-descriptor)).

The default match contains eight contestant slots, three gladiator slots, one slot per exit, a seeded generated map, and bot occupants for unclaimed player slots. A connection is a viewer until it explicitly claims a contestant or gladiator slot. Spectators consume no slot, start no recording, and have no input authority.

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
slots that ordinary map items leave free so a player's drop can be admitted ([42.20](42.20-physics-p9.md)).
Tuning is as it was in the experimental
profiles: the human feel review of 2026-10-28 ([42.20](42.20-physics-p9.md)) accepted it as it
stands and deferred tuning, so nothing here was rebalanced for the switch.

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
assumption to revisit before tuning a travel time above zero).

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

`GameMap.physicsProps` explicitly authors at most 64 unique `crate` placements;
there is no procedural placement or art inference. Circumscribed placement must
clear world geometry and other crates. Actors push crates; ordinary contact has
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
P9's local `/dev/physics` playtest ([42.20](42.20-physics-p9.md)) copies and pins
`content-6` at each reset. Its scenes stage characters, props, the hook, the
squish shell and the jelly; they introduce no match rules. Ballistics (P7), the loot
overhaul (L1/L2) and jelly/squish stay outside the default.

Bots avoid currently visible active actors and solid props within 192 units,
regardless of sleep. Loot remains a sensor. A temporary local route rejoins at
most 256 units ahead; it never moves an actor directly or edits static meshes.
At most eight nearby blockers supply detour corners; every observed blocker
still judges every segment. Search admits at most 192 edges per attempt and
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
rather than discarding external velocity. Existing movement speed modifiers stay
owned by movementSpeed. Floor modifiers and placement behavior follow [29.1](29.1-physics-design.md).
Global navigation retains authored clearance and portal guarantees, while the
local dynamic overlay uses observed physical bodies; see
[22.6.4](22.6.4-dynamic-overlay.md). A conservative route check may reject a
route that a narrower physical body can traverse. Physics is already required
in every match; production capacity qualification remains open (F-14).

## Power cells

Each cell occupies one of the six ordinary equipment slots and never stacks; carrying several costs several slots. Keys remain separate. A battery holds whole charges, up to its capacity (1 for the shipped battery). Charging and escaping are channels (F-22, #1538): press E in reach, then hold still for `channelTicks` (60, three seconds). Moving, including being pushed, leaving reach or a stun interrupts a channel and loses its progress; damage does not. A completed channel at a charger adds one charge. One at an exit spends one charge, from the carried battery with the fewest charges, and escapes. A channel at an exit stops as soon as another contestant spends that exit's slot. E picks the nearest exit in reach with a free slot. Stations can charge multiple contestants. Elimination drops the battery with its charges. The live chain places no traps. When chain trap authoring returns, traps keep at least 850 units from chargers, so required stationary charging is not automatically covered by a trap; implementing spacing across regions is deferred with chain trap authoring ([16](16-deferred.md), [17.2.6](17.2.6-catalogue-questions.md) M22).

## Equipment and inventory

Default content has four ordinary slots and an empty dedicated tool slot, inheriting `content-13`'s layout from #1462. Older six-slot sets (`content-6` through `content-12`) remain selectable. The number keys and slot buttons select equipment, and fire/use activates ordinary items. Items use icons with numeric ammo, stack or charge badges, tooltips and accessible names. M or Move/merge selects the current item for rearrangement. Choose an ordinary destination with a number key or slot button. Matching medkit stacks combine up to three and other items swap. Medkits restore 40 HP. Each cell takes one ordinary slot and never stacks.

`content-18` (#1590) adopted every stage 8 tool from `content-tools-5` with its values unchanged, and `content-19` retains them: the
grappling hook, shield projector, stun pulse, dash and four throwables below, and bot use of the stun pulse, dash and
throwables ([17.8](17.8-loot-rework.md#adoption-1590-2026-12-05)). Corey playtests them as the default; their tiers,
placement and tuning are stand-ins. `content-17` and older sets have no tools, and `content-tools-1` to `content-tools-5`
stay readable for replays. (#1602 removed the ordinary `shield` consumable from the game altogether.)

### Grappling hook (#1582)

`content-tools-1` adds the grappling hook as a tier-4 tool to starred-case rolls in live maps. It starts on the ground when the case opens. Pickup fills the dedicated Q slot and preserves the current selection. With the Q slot occupied, drop the held tool before picking up another. The tool can be dragged from the Q slot into the arena to drop it.

Q fires in the aimed direction. Flight can attach to static geometry or a closed gate, then reels the contestant toward that point with a bounded rope force. Q again cancels flight or the pull. The rope releases near the anchor, when the anchor is lost or blocked, on timeout, or on relocation or loss of the holder or item. A solver break from excessive tension or separation consumes the hook. There is a five-second cooldown from launch, including misses. The range (360 units), standoff (28 units), maximum force (8,000), tension threshold (12,000), and other tuning are playtest stand-ins. The first slice supports human activation.

### Shield projector (#1585)

`content-tools-2` adds it: starred cases can roll a tier-3
shield projector alongside the grappling hook. Equip it in the dedicated tool slot and carry a charged
battery. The projector activates after one second and protects up to half of current maximum health.
The tool is passive. Its charge and phase appear beside the wearer's health, and the wearer's arena ring
glows while it can absorb damage. Partially depleted shielding begins recovering after three seconds without
shield damage. A crack spends one battery charge and leaves the projector inactive until it refills. A spent
charge is also unavailable to spend at an exit. A charger restores individual battery charges, shown as
filled and empty pips on batteries with capacities of one, two or three. Only the shield projector provides
shields (#1602 removed the ordinary shield consumable). See [17.8](17.8-loot-rework.md#experimental-shielding-decision-corey-2026-12-05-1585)
for the spend order and provisional tuning.

Contestant bots seek and automatically pick up a shield projector into an empty tool slot only when their
total carried battery charge exceeds the existing one-charge extraction reserve. An equipped bot projector
is powered only while total carried charge exceeds that reserve. If a crack leaves only the reserve charge,
the projector goes unpowered. Recharging spare charge powers it again through its normal wind-up. Bot use is
passive and has no Q action.

### Stun pulse (#1586)

`content-tools-3` adds it: starred cases can roll
the tier-3 Stun pulse into the Q slot. Tap Q while active and unstunned to spend one carried
battery charge and emit a ring centered on the contestant after movement. It reaches other
active contestants and gladiators whose lag-compensated body centers are within 30 world
units, inclusive, through cover. Affected actors have the standard stun for 30 ticks
(1.5 seconds) starting on the next tick. An overlapping stun keeps the later expiry.

The ring marks the full radius and the owner's feed confirms the charge spent. The battery
loses a filled pip even on a miss. An empty charge cannot power the pulse or an exit. See
[17.8](17.8-loot-rework.md#experimental-stun-pulse-1586) for battery selection and claim timing.

### Contestant dash (#1587)

`content-tools-4` adds it: starred cases can roll
the tier-2 Dash tool into the Q slot. Tap Q while active and unstunned to dash immediately
in the current aim direction at 600 units/s for 4 ticks (0.2 s, 120 units unobstructed),
with unlimited uses on a 120-tick (6.0 s) cooldown. Dash drives the contestant's physics motor
through normal Rapier substepping and collision authority against map geometry, closed gates,
props and other actors; getting stunned interrupts an active dash. Duration, speed, cooldown,
tier and container placement are playtest stand-ins ([17.8](17.8-loot-rework.md#experimental-contestant-dash-1587)).

### Contestant throwables (#1588)

`content-tools-5` adds them: starred cases can roll
four stackable throwable tools (carrying both `tool` and `throwable` loot labels) into the
Q slot: Concussion grenade (tier 1, stack 3, spawns 2), Throwing star (tier 2, stack 5, spawns 3),
Flashbang (tier 3, stack 3, spawns 2), and Explosive grenade (tier 4, stack 3, spawns 2).
Matching throwables picked up from the ground stack into the Q slot up to capacity, leaving
any excess on the ground; occupied Q slots reject other tools until dropped, and dropping a
stack scatters one ground item per unit.

Tap Q while active, unstunned and off cooldown to consume one unit (clearing the Q slot on the
last unit), start the tool's cooldown, and launch along the current aim; pressing Q on cooldown
rejects with `SkillCooldown` without consuming a unit. Throwing stars fly fast (48 units/tick,
18-tick life), deal 35 direct damage on contact, emit no shot or gunfire hearing cue (silent),
and have a 6-tick (0.3 s) cooldown. Grenades fly at 24 units/tick with 0.90 per-tick drag over
an 18-tick (0.9 s) fuse, stop against shot-blocking geometry or closed gates, and detonate on
fuse expiry along clear sight: Explosive grenade deals 50 direct damage and radial impulse
(radius 120, world impulse 300, actor cap 600); Flashbang applies 40 ticks of standard stun
(radius 140, extending any existing stun window without adding); Concussion grenade applies radial
impulse (radius 130, world impulse 500, actor cap 600) with no damage. All three grenades share
a 30-tick (1.5 s) cooldown.

Each throwable has its own ground and HUD icon, displays its remaining count on the Q slot (and
ground stack pips above 1), renders its projectile in flight (a spinning cyan-silver star or
rimmed grenade canister), and draws a distinct detonation burst (`explosion` orange fireball,
`flash` white-gold burst, `concussion` turquoise shockwave ring) with matching event lighting.
All tuning values are playtest stand-ins ([17.8](17.8-loot-rework.md#experimental-contestant-throwables-1588)).

### Inventory controls

Drag an occupied slot at least eight screen pixels to another slot to move,
swap or merge it. Release over the arena canvas to drop that source item beside
the player, using the same placement and pickup delay as G; the pointer does not
choose a remote world location. Releasing over other UI cancels. Mouse and touch
share the gesture, including touch dragging while another finger holds the move
stick. Cancellation, blur, dialogs, inactive players and replay mode prevent
unfinished gestures from producing inventory commands. Inventory changes remain
authoritative; the UI does not move items before the server responds.

E swaps nearby loot into the selected slot when full. G or Drop selected drops the whole selected slot; a one-second owner pickup delay avoids immediate recollection. Drops retain cell charge and remaining weapon ammunition. Under reloading (`content-14`), spawned and dropped firearms carry their loaded magazine (12/30/6 rounds for pistol/rifle/shotgun) and reserve rounds live in separate family counters; under older non-reloading sets, pistol/rifle/shotgun pickups start with 48/90/24 rounds, capped at 192/360/96 per weapon, and matching weapon pickups replenish ammo even with full inventory. One shot costs one round, including a shotgun's five-pellet shot. Existing damage/cooldowns remain pistol 10/8 ticks, rifle 6/4, shotgun five 7-damage pellets/18. No contestant ability slot is implemented.

### Item instances (L0, #442)

Every match requires `itemInstances` (#976), giving every item a persistent identity alongside
`worldPhysics`. `content-equipment-1`, which selected it on the legacy mover, was retired in #920.

Ground `id` is the persistent instance identity. Carried entries retain it as
`instanceId`, with a `lineageId` naming the original root. A whole pickup/drop
keeps that identity; splitting retains the original on one survivor and allocates
deterministic `instance-N` children for the others. Merges retain the target's
identity/root and retire the fully consumed source. This is bounded root lineage,
not an accumulating ancestry log. IDs for old carried entries are assigned in
player-ID/slot order before tick actions. A separate recorded `itemSerial` counter
does not consume legacy RNG or event IDs; initial IDs in its namespace are reserved.
Item definitions remain kind/weaponType; optional quality 1..5 is preserved; under L0
alone it does not alter statistics (L1 below). Only equal qualities merge (omitted quality means 1).

Utility stacks stay capped at three in inventory; partial ground transfers retain
the source remainder. Drops scatter one ground entry per utility unit. Optional
drops reject the entire operation if the content's logical ground capacity
or bounded placement search cannot represent it. Inventory and allocation state
are unchanged on rejection. All shipped sets use 65,536 entries, as described
under [capacities](#capacities-and-the-objective). Full-inventory E swaps stage pickup and outgoing drop
together; an incomplete incoming refill rejects that swap without transferring
ammo. Automatic matching pickups still refill partially. Both E and automatic
pickup honor the one-second self-drop delay. Competing pickups resolve in lexical
player-ID order in this separately versioned loop.

Mandatory death drops may exceed the optional capacity and fall back to the
player's position when scattering is impossible. They remain ordinary recoverable
logical loot, including fully charged cells. Capacity never deletes their value.
A malformed carried entry that no ground record can represent is cleared without
halting the tick; well-formed value always drops.
The mandatory reserve is all carried value: at most eighteen utility units per
six-slot inventory, with no cap rejection. Overflow creates no extra value and
is bounded by the match's finite admitted loot quantity; repeated transfers do
not grow it. World physics reserves drop bodies separately (`worldPhysics.dropReserve`) and keeps this logical fallback when
body admission fails; L0 identity/transfer rules themselves create no bodies or joints.

### Weapon quality (L1, #443; retired #1427)

`content-loot-1` and its damage-only quality multiplier (`1.00/1.08/1.16/1.24/1.32`) and
content-only tier mixes retired under #1427 ([17.8](17.8-loot-rework.md) LR2). Item instances (L0)
still keep `quality` through pickup, drop, death, snapshots and schema-11 recordings, and never
merge or refill across qualities (an omitted quality is 1), without multiplying weapon damage.
Old recordings that name `content-loot-1` keep their display labels in `shared/presentation.ts`.

For F-12 (#1522), a match may select a catalogue definition for a specific model and tier.
Ground and carried weapons use their quality to select their combat, hearing and ammunition parameters.
Weapon pickups show one to five tier pips at full detail. Zoomed-out pickups use the tier colour.
HUD weapon slots show both the tier colour and pips independently of world zoom.
Qualities with no selected definition use that model's tier-1 parameters. Live frames and current
recordings carry the weapon's rounds. If an older frame omits rounds, the HUD falls back to the
base model's ammunition in its display descriptor.

`content-weapons-1` opts into pistol, rifle, shotgun and SMG in tiers 1–5. The SMG fires a single
projectile with deterministic angular spread and has a faster cadence and shorter reach than the rifle.
Both draw from the same automatic reserve. Weapon pickups and HUD slots show one to five pips beside
their tier colours. The default `content-15` (#1531) adopts it; `content-14` selected the original three models at tier 1.

### Bleed and healing loot (#1558)

The default `content-17` (#1558 step 7) adopts bleed, the bandage, the channelled health kit and burn from the opt-in
`content-bleed-1`, with the same values (F-23, [17.8](17.8-loot-rework.md#stage-7-answers-corey-2026-12-04)).
`content-16` and older sets have none of it, and `content-bleed-1` stays readable for replays.
- **Bleed.** A weapon projectile or a gladiator's melee hit carries a bleed part beside its direct damage. On a
  contestant it joins a pending pool, which stacks and drains into health past the shield. What is pending never
  exceeds the contestant's unmodified maximum health (before burn and kill growth). Each bleed step drains a fixed share
  of what is pending, never less than a floor and never more than is left, so a large bleed drains fast and a small one
  tails off at the floor (17.8 "Bleed drain", #1570). If the
  shield absorbed any of a tick's direct damage, that tick's bleed is lost. A gladiator takes the bleed part at once as
  direct damage, so it never bleeds. A bleed tick can eliminate. The kill goes to the last actor that dealt the
  contestant direct damage, even damage the shield absorbed whole, since Corey's rule names the kind of damage and not
  where it landed. It goes to nobody if that damage came from a trap or hazard. Traps, hazards and skills carry no
  bleed.
- **Bandage.** It is picked up where it lies, only by a contestant who is bleeding. It ends the bleed, heals nothing
  and takes no slot. It rolls from loot tables like any `consumable` and `health` item.
- **Health kit.** Fire/use with the medkit selected starts a channel (3 s) instead of healing at once. It can start
  while the contestant is hurt or bleeding, even at full health. Movement and stun interrupt it, as at a charger, and
  so does the kit leaving the inventory. Starting it while channelling at a charger or an exit replaces that channel,
  as any new channel does. On completion it spends one kit, heals 40 and ends the bleed; if the
  contestant is no longer hurt or bleeding, it ends without spending. Shields stay instant.
- **Placeholders.** Bleed steps every 10 ticks, draining 15% (0.15) of what is pending in default `content-19`, at least a fixed 2 HP (`bleed.share`, `bleed.floor`). `content-18` retains its fifth-share value (0.2). The unmodified maximum is a contestant's starting 100 (`CONTESTANT_HP`). Bleed parts are pistol 6, rifle 3, shotgun 2 a pellet, SMG 2
  and melee 10. These are generous stand-ins (17.8 "Still open").

- **Blood** (#1558 step 4). Each bleed step that drains a contestant's pool throws one drop. It flies for 4 ticks
  and lands behind the bleeder, in a 90° arc centred opposite its aim, 20 to 44 units from where it stood
  (`rust/core/src/tick/blood.rs`). There it stays as a decal, carrying the tick it landed on, until its lifetime is
  spent, and then it leaves. Its age is the current tick less that tick, over the lifetime, and its colour follows
  17.8's five stops ([Blood colour and age](17.8-loot-rework.md#blood-colour-and-age-corey-2026-12-04)). A drop
  never lands in static geometry: a disk of the decal's radius is cast from the bleeder toward the landing
  point against walls, closed doors and the map's edge, and the drop's centre stops where that disk first touches, so
  the whole decal lies on open ground (Corey, 2026-12-04, on #1565). Props and actors don't stop it. The cast at the
  throw plans the flight; the landing is settled on the touchdown tick, after that tick's door changes, by casting again
  from where it was thrown, so a door shut during the flight stops it short. Where even the throw's origin has no room
  for a whole decal (a body narrower than a decal against a wall, which no shipped profile allows, or a door shut over
  the spot), the drop is lost. The arc draws
  from its own hash domain, never a match RNG, and a drop's ID is the match's count of drops thrown, never reused, so
  content without bleed throws nothing and its RNG and ID order are unchanged. A drop names nobody. Its decal's radius
  follows how full the pool was before the step, as a share of the unmodified maximum: 4 units for a trickle to 14 for
  a full pool, the radius growing with the square root of the fullness (#1570; Corey, "Possibly the size of blood splats dependent on that as
  well"). The flight time, distance and arc are content parameters (`bleed.flight`: 4 ticks, 20 to 44 units, within a
  quarter-turn arc centred opposite the bleeder's aim, 45° either side; #1566, [27.2](27.2-tick-architecture.md#live-adapter-3d1)). The radius range of 4 to 14 is a stand-in defined by
  the core's blood stage. In default `content-19`, an
  eliminated actor throws a radial burst of `deathBlood.count` (8) drops around its body before its body is
  removed, using the content's `deathBlood` (6-tick flight, 16 to 56 units, 0.4 to 1.0 fullness, 1,200-tick lifetime) and its
  own hash domain (`death_blood_sample` in `rust/core/src/tick/order.rs`), drawing no match RNG. Both contestants and gladiators throw the burst (#1621, #1625).
- **Placeholders and removal.** A decal lasts 1,200 ticks (60 s) once landed (`bleed.bloodTicks`, or
  `deathBlood.lifetime` for death bursts), a stand-in like the other bleed numbers. Nothing else removes a decal:
  there is no cap. Over a decal's lifetime, the count is bounded by the bleed rate (at most one drop per bleeding
  contestant per bleed interval) plus `deathBlood.count` (8) drops per elimination when the content has `deathBlood`,
  and expiry is a pure rule of a decal's own ticks, so every reader drops it at the same tick and a client can forget one
  it no longer receives (15).
- **Burn** (#1558 step 5, [17.8](17.8-loot-rework.md#burn-answers-corey-2026-12-04)). A fire source deals a share of
  its damage as burn: today the flame trap and the closing hazard wall. Damage is tagged with its kind where it is made,
  so a later fire weapon tags its own. Burn takes the shield first and then health, like direct damage, and what reaches
  a contestant's health also lowers that contestant's maximum health by as much, for the rest of the match. Healing
  reaches only the reduced maximum, and nothing clears burn yet. A gladiator takes burn as direct damage, with no loss
  of maximum. Burn is damage that lands, so its source counts as a hitter: a burn elimination credits it, and nobody
  when it is the match's wall or a trap. Within one tick, direct damage meets the shield before burn does. If the
  shield absorbs any of a tick's burn, that tick's bleed is lost, as it is for direct damage.
- **Burn placeholders.** The flame trap's damage is all burn (share 1), and the hazard wall's is half burn (0.5).
  These are stand-ins (17.8 "Still open"). Hazard areas, mines, turrets, spiders, weapons and skills deal none.

The client shows them (#1558 step 3, #1572, #1622). A contestant's own health bar is a framed red bar (`public/style.css`) that draws pending bleed as a light-pink segment
(`#F9B6D1`, [17.8](17.8-loot-rework.md#tier-colours-corey-2026-12-03)) at the bottom (start) of the health fill, the share still
to drain, and the normal colour returns when the bleed ends. Shield draws as a thin underline bar along the bottom edge of the
own health track. On the own HUD bar, bleed damage fills smoothly, healing shows a faint preview at the new endpoint immediately while
the solid fill catches up, bleed ticks and shield damage shrink smoothly (without chunks), and direct health damage after
shield absorption snaps and drops a flashing chunk off the top of the fill (into bleed if bleed maxes out remaining
health; when healing and a hit land together, the chunk itself holds the faint preview span above the fill while its
inner piece flashes and falls). Cumulative `bleedDrained` and `hitDamaged` on every actor's own record preserve exact
chunks and bleed shrinks across lethal ticks, mixed ticks, and catch-up batches. The live wire sends pending bleed in the viewer's own record
only, never another player's. The kit's channel shows its progress in the channel bar, read as healing. A bandage
on the ground has its own pickup art. A contestant learns of a landed decal by
seeing it, as a line-of-sight tracking cue, and keeps it until it leaves; it is drawn in its colour at the current
tick, even out of sight (step 4, [15](15-information-rules.md), [29.4](29.4-drawing.md)). Burnt max health is a near-black section (`#1F1714`) at the end of the own health bar, whose track
spans the maximum before burn (step 5). The wire sends `burnt` in the viewer's own record only. Other players'
over-head bars update immediately, showing health over their reduced maximum and shield as a second bar below it (no bleed or burnt).

Bots (#1558 step 6, [18](18-bot-intelligence.md) B-06 to B-08; `rust/core/src/tick/bots/`):
- **Bleeding badly** (B-06). A contestant bot judges its health as health less its pending bleed. Below the medkit line
  (65, the line it already used a medkit at) it uses its kit: with the channelled kit, even at full health, and only with
  no threat in sight (B-04), so it never selects the kit to fire it under threat. It selects a kit only when using it would take, and stands still on the tick a channel starts. While bleeding badly and no kit is
  about to cure it, it detours for a bandage it sees nearby, as for any wanted loot.
- **Blood trails** (B-07, #1559). In the existing default, a gladiator follows the freshest landed decal it can see,
  by the sight test it sees actors with, while the decal's age is at most half its lifetime. Sight and heard gunfire
  outrank a trail. It looks every discovery interval, staggered by roster slot, and at once after investigating a
  decal. A decal is investigated when the gladiator comes within 48 units, stalls for 200 ticks or finds no route; from
  then on only blood that landed later, or another decal that landed on the same tick, is a lead. Contestant bots keep
  no blood memory (Corey, 2026-12-04).
  In default `content-19`, gladiators discover both bleed and
  death decals by their existing sight test while each decal is at most half aged. They check on the staggered
  discovery interval and scan again as soon as they reach a decal, remembering each known fresh decal until it reaches
  half age. They follow the freshest outstanding decal first and check whether any known decal is within 48 world
  units. It sets aside a decal if there is no standing point within reach, no route, or a 200-tick stall.
  When no pending fresh decals remain, a local search starts only if this investigation
  reached at least one decal, including when other leads were set aside as unreachable. It centres on the most recently reached decal, using the freshest reached decal to break
  ties for decals reached on the same tick, and searches clear local waypoints within 240 units for up to 10 seconds,
  or until those waypoints run out. The search yields to a visible enemy, heard gunfire or a fresh blood lead. Waypoint
  selection uses a fixed order and skips a waypoint after 40 ticks without closing the distance by 16 units.
- **Burn** (B-08). An opportunistic contestant whose maximum health burn has cut below 75% of its base (maximum plus
  burnt, an agent placeholder) plays as a cautious one: it starts no fights with rivals and avoids heard gunfire. It
  still fights back when attacked. Bots don't avoid fire (B-13).

`content-15` also replaces non-weapon definitions' tiers (`MatchContent.itemTiers`): medkit 1 and
battery 3 (Corey's playtest, [17.8](17.8-loot-rework.md#playtest-feedback-corey-2026-12-03); #1602 removed the ordinary
shield consumable). A tier-3 item never comes from
the `starter` table, so batteries come from `general` draws, which favour higher tiers farther right.
Default `content-19` keeps those except the battery: from `content-tools-2` (#1585) the one-charge cell is tier 1, and
the two- and three-charge cells (`cell-2`, `cell-3`) are tiers 2 and 3.

The 5×5 spatial selector (`shared/loot-tiers.ts`) stays for the loot rework (#1431, LR6). It splits
the map's bounding rectangle into five virtual columns and rows. Points on or past an edge clamp
into the outer zone, and a map without extent is column 0, middle row. Mix =
column + 1 + distance from the middle row (0/1/2), capped at 5. A live chain
map's frame is the diamond plan's 5 x 5 zone grid, so its columns are the zones'
tiers; any other map gets the same proportional split of its rectangle.

Novelty is a separate vertical axis (0 in the middle row, 2 at the top and
bottom). Its catalogue is empty until special items are authored, so nothing is
placed by it. Danger reads the same selector but owns its own curves and safety
reservations. The chain places no traps yet (16), so no danger curve is defined.

Ground weapon tiles and the HUD inventory use Corey's lightness-ordered palette for the same
quality field ([17.8](17.8-loot-rework.md#tier-colours-corey-2026-12-03)). Slot tooltips and screen
reader labels also give the weapon's tier.

### Loot tables (#1466)

The resolver in `shared/simulation/loot-tables.ts` takes the match content's item catalogue, the
map dimensions and seed, and a site's stable map ID, world position, table name and loot labels.
It selects the named table's row at the site's 5×5 mix. The `general` table shifts toward higher
tiers as the mix rises. The `starter` table gives all its weight to tier 1 at every position. Keys (access) are not in the item catalogue, so no table draws one until locked doors exist.

Each definition that matches any site label enters its own tier's pool once. The resolver removes
weights for empty pools and draws the tier. If no weighted tier has a match, the resolver uses the
closest matching tier below the row's lowest weighted tier. Sites with no eligible tier yield no
item. The resolver draws uniformly from the selected tier's pool in the authored content catalogue
order. Renaming a definition leaves draws unchanged when it stays in its authored position.
Adding or removing matching entries can change draws. An unknown table name is an authoring error.
The tier and item draws use separate keys derived from the match seed and site ID. The caller can
resolve a site later with the same inputs and get the same definition regardless of other rolls.

Containers (below) roll through the resolver when opened. Builders place every loot site explicitly (`placeExplicitLoot`, `map/micro/loot.ts`), and a naked spawn point rolls through the resolver at generation ([17.8](17.8-loot-rework.md#slice-3-adoption-answers-1468-2026-12-01)).

### Containers (#1468)

A map may place loot containers (`GameMap.containers`): a `gun-case`, a larger `starred-case`,
or an `ammo-canister` (17.8 LR8), each naming a tier table and loot labels. `depot` and `ruins`
place `ammo-canister` containers by default (#1487, #1463), and every builder with a naked `supply` site also places a
naked ammo point (`loose-ammo`, #1531). Builders state explicit loot counts at `LOOT_DENSITY` 2, half of slice 3's 4×
(#1531, `map/micro/loot.ts`). Each container kind is larger in both dimensions than any item it can spill as drawn
(about 27 by 34 with a weapon's tier pips): gun case 52×38, ammo canister 36×32, starred case 64×44 (#1531). A container is a pushable floor body, not an item. Actors push it and blasts move it,
like a crate, and it doesn't block sight. Unlike a crate, it is not solid to hooks or to placement
clearance, so its own contents can land where it stands. Its body dimensions, mass and damping are
placeholders (`shared/simulation/containers.ts`): its mass is a fraction of an actor's (canister 1/8, gun case 1/4, starred case 1/2), and its damping (12) lets a shoved case slide
only a short way (#1531). Floor drag scales each loose body's own damping, so a container keeps its own on every floor. Its position is its body's pose. The frame store keeps
whether each container is open (`TickFrames` records). A container lying in a doorway keeps a gate from closing, as a crate does. Containers count against
the 8,192 live dynamic-body capacity (`DYNAMIC_BODY_CAPACITY`, [29.2](29.2-physics-state-networking.md#bounds)). The setup refuses a map whose opening (active actors, placed items,
props and containers) holds more moving bodies than that capacity. Opening containers and loose
map loot start asleep when their bodies enter physics (#1476). The map payload sent to players never
includes the container list or its rolls. A player learns of a container only through its body.
#1469 measured what bodies cost (42.85), #1476/#1486 and #1468 slice 3 raised the cap to 8,192 with asleep opening insertion, and #1374 removed Node's per-body walks ([42.87](42.87-body-cost-series.md)); #1301 step 2 was closed as superseded ([17.8](17.8-loot-rework.md#proximity-admission-1301)).

An active contestant opens an unopened container within reach (60 units, a placeholder) and line
of sight. A targetless player command can pick the nearest eligible container. Bot commands
must nominate a case. Bots hold interact every tick, so targetless opening would let them open
cases they have never seen, including those concealed by roofs. The HUD shows OPEN and "Open case (E)" when an unopened container is
within reach and the arena shows it. The arena reports the hint from each draw's visibility decision, the one that
draws the case, so a case hidden behind a wall or roof never lights it, and the hint never lags the picture. The hint is for contestants only, and the core decides. The open is instant, with no channel. Gladiators cannot open containers. When several
contestants open the same container in one tick, the seeded contest picks one winner, and the
others are rejected. A contestant bot nominates an observed case from a standing position beside it within reach. Within the existing nearby loot window, a bot prefers a starred case to an ordinary case when it has room for the spill. A bot with full ordinary slots selects its lowest-tier firearm before nominating a visible, reachable upgrade. The core uses the same selected-slot swap as for a player. Batteries and utilities stay in their slots. An opened container stays where it is, shown open, and never opens again
(17.8 C1 to C4).

Contents are rolled at the open, never before. The draw is keyed by the match seed and the
container's stable map ID, uses the tier weights its table has at its placed position, and the
union of its labels. One draw yields one ground item, spilled at the container's position and
placed by the next tick's ordinary placement. A weapon arrives with at most one full magazine when the content enables reloading, otherwise with its content's starting rounds,
and a cell uncharged. An empty draw opens the container and spills nothing. The core holds the draw
(`rust/core/src/tick/loot.rs`), bit-equal to `drawLoot` in `shared/simulation/loot-tables.ts`.

Builders place containers and naked spawn points explicitly through `placeExplicitLoot`, and there is no loot placement toggle ([17.8](17.8-loot-rework.md#slice-3-adoption-answers-1468-2026-12-01)). A bench at about 3.5× density held 6,100 to 6,250 live dynamic bodies on `36×18`, with a tick of about 31 ms mean and 43 ms p99 against a 50 ms budget. Capacity above about 6,250 bodies is unmeasured.

<a id="reloading"></a>

### Reloading (L2, #444; default since `content-14`, #1487 / #1463; `content-ammo-1` retired #1427)

`content-ammo-1` retired under #1427, while the reload and reserve mechanics stay in the core
(`tick/inventory.rs`, `tick/items.rs`) and are active by default in `content-14` (#1487, #1463,
[17.8](17.8-loot-rework.md) LR1).
R sends the reload intent in every match, but only content with `reloading` performs reloads;
M moves/merges everywhere. The physics tick drops reserve ammo and advances the reload among each
player's actions, after the slot drop and before attack; a dropped reserve pickup
is a physical item like any other drop, and an optional drop is refused when no
body can be admitted for it.

A weapon's `ammo` is its loaded magazine and travels with the weapon instance:
a dropped, swapped or death-dropped weapon keeps it, never the player's reserve.
Each contestant holds pistol, automatic and shotgun reserves outside ordinary slots.
Provisional numbers (the user will rebalance, 17.3 Q4):

| Weapon | Family | Magazine | Reserve cap | Reload |
| --- | --- | --- | --- | --- |
| Pistol | pistol | 12 | 72 | 20 ticks (1.0 s) |
| Rifle | automatic | 30 | 120 | 30 ticks (1.5 s) |
| Shotgun | shotgun | 6 | 30 | 30 ticks (1.5 s), whole magazine |

In the default content, map weapons and container spills hold one full magazine when their starting rounds fill it. A pistol with 48 starting rounds holds 12, and no reserve pickup is created beside it. `content-14` (#1487, #1463) enables reloading together with `ammo-canister` and naked ammo sources in `depot` and `ruins`. Contestants start with empty reserves. With reloading enabled, bots use the existing reload action and seek compatible loose ammo and observed ammo canisters when they carry a firearm with reserve room. Canisters are eligible with full ordinary slots.

Ammo pickups are collected by walking over them, even with six full slots. They
add what fits under the reserve cap; the remainder stays on the ground under the
same identity, and a full reserve leaves the pickup untouched. In the default
content, a same-type,
same-quality weapon pickup feeds its loaded rounds to the reserve the same way;
it never merges into the carried magazine. E does not take ammo into a slot.

Default `content-19` adopts `content-manual-weapon-pickup-1` (#1607, #1625),
which requires E or Hand for firearms, including matching kinds and tiers. The firearm
goes into the first empty ordinary slot. With those slots full, it replaces the
selected item and drops that item using the existing swap and owner lockout rules.
Bots nominate firearms through the same pickup rules. Other items keep their
existing pickup behavior.

Picking up a fresh map or container gun equips it with a full magazine and
transfers its bonus ammo to the matching family reserve. The bundle uses the same
number of rounds that the default content would have put in that gun's magazine.
Any rounds above the reserve cap become a loose ammo pickup at the gun's former
position. Player-dropped guns retain their loaded rounds and carry no spawn bundle.

Reloading is a one-shot command. It starts when the selected weapon is not full,
its family reserve is not empty and the player is not stunned; pressing again
while reloading does nothing. Movement continues; attacking is blocked. A change
of selected slot or weapon (switch, move, drop, swap), a stun or elimination
cancels it with nothing transferred. On completion it moves exactly
`min(magazine - loaded, reserve)` once and keeps every unused loaded round.
Default `content-19` adopts `content-auto-reload-1` (#1615, #1625). Firing with an empty magazine and compatible reserve ammo starts a reload (gated by weapon cooldown, stun and same-tick reserve drops), and holding fire resumes shooting once the reload completes. The client shows the player's own reload progress on the reloading HUD slot, the Reload button, and a compact bar below the player's own actor in the arena, clearing immediately when cancelled and flashing the slot on completion ([29.4](29.4-drawing.md#hud-vitals-and-reload-feedback)); other players' reloads remain private ([15](15-information-rules.md)). Within one tick the order is: slot,
move, drop, ammo drop, reload, attack, interact, so R+M in one input moves first
and then reloads the still-selected weapon.

A living contestant may drop up to a requested count of one family's reserve as
one pickup, bounded by what it holds, with the one-second self-pickup delay and
L0's optional capacity and placement refusal. The HUD's reserve chips drop a
family's whole reserve. Elimination drops every non-empty reserve as mandatory
pickups alongside the slots. Bots reload when empty, or when no one is in sight,
and seek ammo while their reserve has room.

## Traps

Mine radius is 65 with a 120-unit blast and 45 damage; actual movement above 0.5 units triggers it once. Turrets target either role within 650 units and fire 12-damage shots on a 35-tick cooldown. Flame cycles last 160 ticks, warn for 40, then fire for 40; cone reach is 240 with wall checks. Spider webs acquire within 240, release targets beyond 360 from home, and grapple within 150 for 10 damage plus 30 ticks of movement slowdown on a 50-tick cooldown. All are prototype balance values.

## Contestant PvP, bots, spawns and gladiator respawn

Contestants can damage each other with projectiles. Bots retaliate immediately; roughly one third have an opportunistic temperament and may initiate fights after 30 seconds within 180 units, expanding to 320 units after two minutes. They avoid shooting directly through a third contestant and seek collision-clear space away from hunters within 170 units while returning fire. Starts are spread by the arrival strategy across its region. No start gets a weapon or a cell, so both take searching (#1677). The former street map's four-block, 400-unit separation is not a promise of the chain map. These distances/times are provisional balance values.

Contestant bots search rather than know (15, #230). With no known cell, or no known charger for an uncharged cell, or no discovered exit with a free slot for a charged one (it heads for the nearest it has discovered, 15), a bot heads for the frontier of what it has seen: the unseen discovery cell next to a seen one that is nearest, with each unit of lead toward the exit worth half a unit of distance, and at least 300 units ahead of the wall. It keeps that target until the cell is discovered, and gives a frontier cell up for good when it cannot be routed to, when the bot has stood inside it for a sample (10 ticks) and still not seen it, or when it is not approached by 16 units within 6 seconds. Coming near is not arriving: a roofed cell stays concealed until the bot is under the roof. An item it stops approaching the same way, such as one seen through a window, is set aside for 30 seconds. Live maps carry three chargers, one per band along the map (52, 55). A bot starts a channel at a charger or an exit only with no threat in sight: a gladiator, or a contestant that attacked it. A rival that is merely close is not a threat, since contestants share chargers. With a threat in sight, its E names a non-channel target (a nominated item or case, or a closed gate) or is not pressed, so walking into reach never starts a channel. Once clear it presses E again (#1538, B-04). It holds still through a channel it has started; with a threat in sight it finishes the channel and fires at the threat, since firing and aiming do not interrupt one (Corey, 2026-12-03, [17.8](17.8-loot-rework.md#stage-61-answers-corey-2026-12-03)). These are provisional tuning values. Gladiators killed during a live match wait 20 seconds, then return at a valid transit station ahead of the wall and at least 1,000 units from active contestants; if none is safe, redeployment waits. Earned upgrades are retained.

## Buildings, doors and windows

Outside a building its roof conceals interior actors and loot, even through a window. Inside, the roof disappears and ordinary wall/window/door sight applies to the outside world. Windows block movement and reaching for items; sight and bullets pass through. Doors can be opened and closed with E by either role, but cannot close onto an active body. These are provisional visibility semantics pending the batched review.

## Room creation

`POST /api/rooms` takes an optional `seed` and an optional `size`. With no seed
the room draws a random one from 1 to 2147483647 (#234), so general play varies;
a named seed reproduces a map, and the room's seed is in its recording. The
deploy dialog starts with a random seed, and `?seed=` still names one. `size` is
a zone size written `12x6`, `24x12` or `36x18`, the sizes a library is authored
for (55); the default is `12x6`, and any other value is refused with a 400 naming
the sizes. The lobby shows the room's size. A 12 × 6 map is 17,280 by 8,640 world
units; each larger size is two and three times that in each direction.
Matchmade rooms are always 12 × 6 with a random seed. The map is generated on a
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

**Match and hazard timing.** The wall has its own close tick (#1627). In default `content-19`, match limits follow map size and the wall closes 30 seconds before the limit.

| Map size | Match limit | Wall fully closed at |
| --- | --- | --- |
| 12x6 | 6:00 | 5:30 |
| 24x12 | 9:00 | 8:30 |
| 36x18 | 12:00 | 11:30 |
| Other sizes | 10:00 | 9:30 |

The wall starts moving after one minute and stops when fully closed. It continues dealing damage until the match ends. Bots use the current wall position for routing and keep their opportunistic fighting windows at 30 seconds and two minutes of elapsed match time.

A shorter custom match gives the wall at least half of the ticks after the opening grace to advance. If the hard limit falls within the grace period, the match ends while the wall is still at its starting position.

## Live chain maps

Live matches use `chain-live-9` (`map/live.ts`): the authored chain library at
48 world units per cell, on the diamond zone plan at its default size (55),
yielding a 17,280 by 8,640 map. Departure places three exits
(`exitCount` 3), each with one slot; the map lists them in `exits`, and `exit`
is the first, for readers that take one point (hunters' fallback start, static
drawing). Each exit carries a discovery beacon. Core sites supply contestant starts,
hunter starts, the charger and six distributed transit stations (52, 54).
Missing, extra or obstructed required starts/exits fail explicitly. The adapter
also refuses absent charging or the wrong transit count; it supplies no corner
fallbacks. Stations retain their owning region IDs.

Combat radii remain 12 for contestants and 23 for hunters; physics movement
bodies use the narrower [character profile](#character-profile-439).
The existing west-to-east wall scales its progress to the actual map width.
The cell-profile contestant-only passage balance is a separate tuning pass;
the live profile does not claim that the hunter is blocked by every
1.5-cell squeeze (52).

Every loot value here is a placeholder, so that there is loot to play with: none is a requirement, and none is tuned or asserted by tests (Corey, 2026-11-05, [17.2.11](17.2.11-navigation-structure-direction.md#loot-placement-is-a-placeholder)). Builders place loot containers and naked spawn points explicitly through `placeExplicitLoot` (`map/micro/loot.ts`). Each site names a tier table (`general` or `starter`) and labels, and the game reweights the table at the site's position. Builders' area quotas are scaled by `LOOT_DENSITY` (2, half of slice 3's 4× since `types-70`, #1531), a stand-in until #1483 sets an area-based rule of thumb ([17.8](17.8-loot-rework.md#slice-3-adoption-answers-1468-2026-12-01)). A naked spawn point is resolved to a ground item at generation by `rollLoot` (`shared/simulation/loot-tables.ts`), which `map/live.ts` calls; a rolled bandage lies as a bandage (`chain-live-6`, #1558). Cells start uncharged. A weapon roll sets its equipment quality from the selected definition's tier. Traps, sensors and locked-door authoring remain deferred for the chain (16), so this library emits none of them. Their existing simulation mechanics still apply to stored legacy maps.

Contestants start unarmed: `chain-live-8` retired the starter pistol that earlier
versions placed beside every start ([17.8](17.8-loot-rework.md#starter-pistols-retired-starter-tools-move-to-builders-corey-2026-12-07-1659), #1677).

Default live matches also get naked test pickups for playtesting (since `chain-live-7`):
one pickup per enabled tool near the first contestant start, the live map's `entry`. The
default `content-19` enables all eight. Since `chain-live-9` the region builder that owns
that start sites them ([20.3](20.3-builders-decomposition.md#starter-tools), #1679):
`liveChainParams` asks for as many `starter-tool` sites as the content has tools, and
`map/live.ts` puts the catalogue's tools on them in catalogue order, after loot, each with
its catalogue tier and throwable spawn count and its site's region. It fails explicitly
when the site count differs from the tool count. `map/live.ts` places no loot, container
or item of its own (#1659).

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
