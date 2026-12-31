# 55. Zone plans

Status: accepted direction, 2026-10-03 (17, "Zone plans and library modules").
The diamond is implemented as the one plan, in
`map/macro/src/chain/zone-plan.ts` (#166). Libraries declare their plan and size and resolve shared modules (schema 3,
[52](52-map-primitives-and-library.md), #168). The diamond is authored at
12 × 6, 24 × 12 and 36 × 18 (#171).

A **zone plan** is a map's macro shape: the paradigm the live game and the
generator share about where a match starts, widens, funnels and ends. This
file is the one statement of it. Other files link here instead of restating
the grid, the mask, the sizes or where placement rules may anchor.

The live game is meant to support a variety of plans in time. The diamond is
the first: "a convenient starting place" that "gives the expanding and
funnelling arc of the game" (Corey, 2026-10-03, 17).

"Layout" already names placement's output (51 stage 1), so the shape is called
a plan.

## Who authors what

| Owner | Authors | Where |
| --- | --- | --- |
| The zone plan | The zone grid and which zones are occupied; each zone's tier and bonus; the zone sizes it accepts and its default; where each placement rule may anchor, as fractions of the map | `zone-plan.ts` |
| A library, one per plan and size | Cell classes, tiles, tile sets and set pieces; which set pieces belong to which class; each class's quota and the core elements it owns | `map/macro/content/` (52) |
| Region strategies | Everything physical inside a region | `map/micro/` (54, 20) |

- **Hand authored per size.** Quotas, class membership and footprint sizes
  stay hand authored for each plan and size. The plan doesn't scale them
  (Corey, 2026-10-03, 17). A piece that is enormous at one size may be medium
  at another.
- **Sizes are authored, not free.** Game mode accepts only the zone sizes a
  library is authored for. Playground mode accepts any size (51).
- **Rule names are the engine's.** The placement rules (`start`, `end`,
  `enormous`, `medium`, `small`, `charger`, `transit`) are the engine's
  vocabulary. A library's set piece class names the rule it uses (52), and the
  plan says where that rule may anchor.

## The diamond

The zone grid is 5 × 5, and 13 zones are occupied: those within two steps of
the centre by Manhattan distance. Each cell below is tier + bonus, as the
design notes draw it:

```
X X 5 X X
X 3 4 3 X
1 2 3 4 5
X 3 4 3 X
X X 5 X X
```

- **Tier** is horizontal progression: the zone column plus one, 1 to 5.
  Entry is the western tip, and exits are at the eastern edge.
- **Bonus** is the novelty axis: zone rows away from the middle, 0 to 2. How
  tier and bonus combine is 17 M16; the code keeps them separate. Loot rises
  by tier (52, "Tier zones and the mask").
- **Size:** every zone is `zoneWidth × zoneHeight` tiles, so the map's grid is
  `5 × zoneWidth` by `5 × zoneHeight` tiles. The map is exactly the tiles the
  occupied zones cover, and its boundary stair-steps, unless a recipe asks for a
  [rounded edge](#rounded-edge).
  - The authored sizes are 12 × 6, 24 × 12 and 36 × 18 (#171),
    each with its own library (52). At 6 cells a tile and 48 world units a
    cell, a stepped 12 × 6 map is 17,280 by 8,640. The rounded edge makes a room's map larger
    ([14](14-match-rules.md)).
  - A room can be created at any authored size as a lobby choice (#184, 14);
    the game server opens matchmade rooms, and rooms that name no size, at 24 × 12. The chain, tests and
    tools default to 12 × 6. Per-tick and client cost
    at each size is in 42: 36 × 18 exceeds the tick budget at p95 for a
    single room. The larger sizes are also in generation, the Map Lab, CLI,
    MCP and tests.

<a id="rounded-edge"></a>

### Rounded edge

Corey, 2026-12-28: the stepped diamond is "a core structure", and around it goes "a rounded
diamond", with "geometry that generally follows the curve". [#2225](/corey/astra_test/issues/2225)
tracks it. The `arenaEdge` param turns it on. Every room asks for the enclosing edge
(Corey, 2026-12-30, [22.3](22.3-server.md#region-playtests)). In the map chain it is off by default: absent or `stepped`, maps are unchanged.

- **The curve** is a superellipse with exponent 1.3 (Corey's number), stretched to the map's
  proportions. Generation may not raise to a fractional power
  ([53](53-map-artifacts-and-tools.md#one-seed-decides-the-whole-map)), so `map/tools/bake-arena-curve.mts` bakes it
  into the points of `map/macro/content/arena-curve.json`. Those points, joined by straight
  lines, are its one definition. To try another exponent, bake again.
- **Two sizes.** Corey chose `enclosing` (2026-12-29). `inscribed` stays behind the param until the chain's own default changes.
  - `inscribed` fits the curve in the map's bounds, as he first described it. It passes a little inside the
    core, so the four end zones stand past it as stubs. It adds 23% more ground.
  - `enclosing` scales it up 9% to pass through the end zones' corners, and nothing stands past
    it. It adds about 44% more ground. The map grows by a margin that holds the curve's tips: at 12 × 6,
    three tiles west and east and two north and south (`mapTiles`).
- **The core stays whole** either way. Placement rules anchor in the plan's own grid, so the landing and the
  evac stay on the core's western and eastern edges, with a tip of the enclosing curve beyond each.
- **Added tiles** take the tier and bonus of their place in the zone grid, and a tip carries on its end zone's. A cell of one whose centre
  lies beyond the curve is outside the map, exactly as the ground past any map edge is, so no
  region, portal or brief ever holds it.
- **The band.** Added tiles with the outside within four cells, corners included, are locked to the
  `arena-edge` tile before the solve. That leaves room for a wall and a way past it. Its classes, `EDGE_CLASSES`, have their own
  region type, `edge`, which builds [the arena's outer wall](54.1-ground-and-friction.md#edge).
- **Sections.** Corey, 2026-12-29: the band must not be "a completely passable band of a region all the way around the arena". A region
  keeps its portals joined inside itself, so the band is cut into regions about 30 cells long at 12 × 6 and 60 at 36 × 18. Both sides
  of a cut are hinted, so there is never a portal between two sections, and their inner sides near it are hinted too. The way from
  one to the next is through the regions behind. Every section after a cut asks its builder for a wall across the band
  there (the class param `crossing`). At least three of a section's inner sides stay open, so the solve can always join it.
- **The wall's line** is the curve as straight panels about six cells long, mirrored from one quarter. Each edge region's
  brief carries the panels near it (`edgeNear`).
- **Behind the band** the fill places ordinary tiles, and only `small` set pieces may stand there.
  Quotas are unchanged, so set pieces are spread thinner.
- **Loot and danger** read a fifth of the whole map's frame ([14.1](14.1-equipment-and-loot.md)), and the enclosing
  curve's margin widens that frame, so near the zone lines a site can roll as the next zone's. [42.101](42.101-curved-arena-edge.md#in-the-game)
  has the size of it. The [smooth tier field](14.1-equipment-and-loot.md#smooth-tier-field) lies on the zones instead, and rooms use both.

`map/macro/src/chain/arena-edge.ts` owns all of this. [42.101](42.101-curved-arena-edge.md) measures it.

### Where placement rules anchor

Fractions are of the map's columns and rows, in tiles, so the regions scale
with zone size. A piece's anchor is its western column; `width` is its extent
in tiles.

| Rule | May anchor |
| --- | --- |
| `start` | touching the western edge |
| `end` | reaching the eastern edge |
| `enormous` | inside the middle half of columns; instance *n* in vertical third *n* mod 3 |
| `medium` | starting in the western third, or reaching into the eastern third |
| `small` | anywhere |
| `transit` | one band per instance across the central 76% of columns (12% to 88%), each band inset by a tile on both sides so neighbouring transit regions can't merge |
| `charger` | one band per instance across the central 84% of columns (8% to 92%), inset by a tile like `transit`'s, so chargers fall along the run from landing to evac (#230) |

The order rules place in and how a class's pieces are drawn belong to
placement (51 step 4). Quotas belong to the library (52).
