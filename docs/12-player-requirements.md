# 12. Non-negotiable player requirements

P-01 through P-16 describe the core implementation and its acceptance evidence.
Accepted improvements and their status are tracked separately as F-01 through F-29
in [13](13-accepted-features.md). Implemented numeric defaults are in
[14](14-match-rules.md).

| ID | Requirement | Acceptance evidence | Status |
| --- | --- | --- | --- |
| P-01 | The arena is elongated left-to-right, diamond-shaped, and larger than one camera view. | The default 24 × 12 room is 37,824 by 18,912 with a rounded diamond outline ([55](55-zone-plans.md#rounded-edge)); collision and rendering use its actual owned cells. Live view shows only part of it. | Implemented |
| P-02 | Tile templates compose the map; movement remains continuous. | Authored tiles and set pieces feed region strategies through the generation chain (51); the live adapter consumes their geometry (22). | Implemented initial chain |
| P-03 | The hazard advances from contestant entry toward extraction and pressures both roles. | `hazardX` advances against real time; actors behind it take damage; the match has a fixed duration. | Implemented |
| P-04 | Contestants are smaller/faster and can use passages that block gladiators. | Physics movement bodies are narrower than the retained combat radii; [14](14-match-rules.md#character-profile-439) owns their sizes. A 0.625-cell squeeze (52) admits a contestant and not a hunter; shared squeeze techniques are pending ([#2004](/corey/astra_test/issues/2004), [#1967](/corey/astra_test/issues/1967)). | Bodies implemented; squeeze placeables pending |
| P-05 | Contestants collect environmental items that affect the current match. | Weapons, batteries, tools and healing items are generated in regions and collected authoritatively. | Implemented |
| P-06 | Access charges open optional barriers without making keys mandatory for escape. | Legacy locked-door mechanics remain supported; chain doors are currently unlocked (14). | Mechanics implemented; chain authoring pending |
| P-07 | There are few escape places. | Three single-use exits each take one battery charge (F-03). | Implemented |
| P-08 | Gladiators have distinct kits. Each contestant death earns every gladiator a card choice at a station. | [12.1](12.1-gladiator-kits.md) describes the design and [14.2](14.2-gladiator-overhaul.md) the default's kits and cards. | Implemented; F-26 and F-27 in playtest |
| P-09 | Gladiators have movement options contestants do not. | Six authored transit regions provide stations for hunter-only travel and safe redeployment (52, 54). | Implemented, with F-28 in [14.2](14.2-gladiator-overhaul.md#recovery-travel-and-return) |
| P-10 | Stealth and detection are legible. | Cover and cloak defeat detection. `hazardSites` places directional cameras on chain maps ([14](14-match-rules.md#authored-hazards-1936)). | Partial in live chain |
| P-11 | Solid obstacles block vision and projectile travel. | Solid walls and closed doors occlude; windows pass sight and shots but block bodies and item interactions. | Implemented |
| P-12 | Desktop controls separate movement and aim. | WASD/arrow movement and pointer aim; left mouse fires. | Implemented |
| P-13 | Touch controls support simultaneous movement and aim/fire. | Independent virtual sticks are tested with two concurrent touch contacts. | Implemented |
| P-14 | A player cannot see the whole live battlefield. | Camera follows the player. Full-map views are completed replays, the delayed directed spectator stream (never to a player holding a slot), and the dev view, offered only under a permitting `DEV_TOOLS` policy ([15](15-information-rules.md), [24.6](24.6-dev-view-and-directed-presentation.md#dev-view)). | Implemented |
| P-15 | A player can replay exactly what the authoritative server recorded. | Normal recordings retain every tick with commands, map and SHA-256. Storage pressure may omit whole frames without pausing gameplay; recovered recordings are labelled incomplete and playback preserves recorded timing. Permanent recording failures notify viewers without ending the match. | Implemented with explicit failure policy |
| P-16 | Server authority prevents client-side state injection. | Inputs are bounded, sequenced, rate-limited, and validated; clients cannot set position, health, inventory, or outcomes. | Implemented |

## Gladiator overhaul

[12.1](12.1-gladiator-kits.md) owns the pre-alpha kit designs, how a hunter builds
power at stations and the intended matchups. See [17.9](17.9-gladiator-kits.md)
for Corey's answers and [13](13-accepted-features.md) F-26 through F-29 for status.
The default plays the four kits below by the rules in [14.2](14.2-gladiator-overhaul.md).

## Roles in the current prototype

| Role | Strength | Constraint | Growth |
| --- | --- | --- | --- |
| Contestant | Smaller body, faster movement, four ordinary slots and one tool slot, no innate ability | Fragile; escape places are scarce | Weapons, batteries, tools, healing |
| Pyromaniac | Flamethrower and a forward jet boost | Overheating locks the weapon | Station cards |
| Ice hunter | Frost spray slows and freezes. Ice spike shatters. | A freeze lasts briefly and the spike can miss | Station cards |
| Hook | A tow line that reels a runner in | Windows and solid props stop the line | Station cards |
| Brawler | Jabs, heavy punches and a sidestep | Must reach its target | Station cards |

Contestants can shoot each other and compete for equipment and escape slots.
Every contestant's death gives each gladiator a card to pick at a station. Gladiators
killed in combat keep their cards and respawn at a safe transit station after a
[countdown](14.2-gladiator-overhaul.md#recovery-travel-and-return) that grows with
their deaths and the contestants gone. Human PvP incentives and balance remain playtest questions;
see [17](17-open-questions.md).

Default matches have three gladiators (F-11); see [14](14-match-rules.md) for
the roster and selectable content. Pyromaniac, Ice hunter and Brawler start in it, and a
player can pick Hook. The two-gladiator `content-1` is retired.

## Information and counterplay

Solid walls and closed doors block ordinary sight and projectile travel. Windows
pass sight and shots, while roofs hide interiors on screen until the player
is inside or near an opening ([15](15-information-rules.md#covers)). When a mounted security
camera spots an exposed contestant, only that contestant sees its narrow cone
flash. Each camera can flash for each contestant at most once per second.
A contestant can break sight with cover or
avoid detection while cloaked. Camera marks appear on the schematic minimap even
when direct sight is blocked. Camera viewing stations are deferred.

Default transit cycles gladiators among stations ahead of the hazard and has a
cooldown. Selectable destinations and distance-based travel time are implemented
under `content-10` and its successors (below), with travel time tuned to zero.
Contestants cannot use it. Physical gaps and movement speed provide escape
opportunities between transit points.

<a id="transit-route-selection"></a>

### Transit route selection (#692)

The controls below describe the default prototype. Under F-28,
**E** opens the [station menu](12.1-gladiator-kits.md#station-actions).
Players select and confirm a destination. During the trip the camera
follows the route over static terrain with other actors hidden.

Corey, 2026-10-30, on #683: the destination is **"Make it selectable"**. Built under `content-10`
([14](14-match-rules.md#transit)):
- **Rule and travel time.** A ready gladiator may choose another station ahead of the wall;
  plain interact keeps the cycling destination. [14](14-match-rules.md#transit) owns destination
  validation, refusal, travel-time tuning and the in-transit state.
- **Telegraphing.** The rail effect at departure and landing stays the only tell to contestants (Corey,
  #692: "Current effect only").
- **Client.** The camera cuts to the destination on landing. The in-transit state is what a later
  travel animation would show. While the player can transit, the minimap rings every station it may go to, the default
  more strongly. A click or tap on a ring transits there, and E still goes to the default. Gladiators
  already see the whole map (15), so showing every station reveals nothing new. This replaces the
  hold-to-pick gesture first proposed (hold interact, release on the selection, Esc cancels): rings shown
  whenever a transit is possible need no hold or cancel, and the same tap works on touch. Off-screen edge
  markers for stations are not built.
- **Bots** (#683, built under `content-11`, [14](14-match-rules.md#gladiator-bots)). Bots send the same
  input. A gladiator takes transit to the station nearest its goal when the walk to a station plus a small
  fixed cost beats walking. With no contestant seen and nothing heard, it sweeps regions ahead of the wall,
  where contestants are likely to be, rather than waiting at a station (Corey, same day).
- **Input contract.** The station choice is the `transit` input field: sanitized and recorded like the
  others (24, 26).

The rules governing what any viewer may know are in [15](15-information-rules.md).
