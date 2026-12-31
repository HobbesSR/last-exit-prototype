# Opening weapon searches (#2252)

## Paired arenas

Run `node tools/measure-search-loot.mjs` from the repository root after
`npm run core:build`. Each pair shares its generated region layout, search
sites and tier field. Seeds 1–16 at each size give 240 contestant starts.
The script applies the live adapter with each content set, counts loose
firearms and rolls every case and trunk using the map seed as the match
seed. A mixed site counts only when it actually rolls a gun. High counts
the weapon-only starred sites. Other stars can still roll a weapon from
their authored mix.

| Arena | Content | Guns | Guns per contestant | Stars with guns | High | Nearby guns per map |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 12 × 6 | 25 | 291 | 1.21 | 6/159 | 0 | 2.06 |
| 12 × 6 | 26 | 368 | 1.53 | 57/159 | 54 | 3.81 |
| 24 × 12 | 25 | 1,065 | 4.44 | 20/606 | 0 | 2.13 |
| 24 × 12 | 26 | 1,322 | 5.51 | 251/606 | 236 | 4.00 |

A nearby gun is within 1,800 world units of any start, counted once per
map. Each start also contributes its own straight-line distance to the
nearest gun. Doors, detours and competition can increase the time it takes
to collect one. The median and p90 use nearest ranks.

| Arena | Content | Mean | Median | p90 |
| --- | --- | ---: | ---: | ---: |
| 12 × 6 | 25 | 984 | 998 | 1,290 |
| 12 × 6 | 26 | 940 | 941 | 1,231 |
| 24 × 12 | 25 | 1,037 | 1,023 | 1,359 |
| 24 × 12 | 26 | 922 | 918 | 1,214 |

The stored seed 9 arena is **12 × 6**. Its 14 guaranteed guns plus a mixed
trunk gave 15 guns on this roll. With the [search rules](../../14.1-equipment-and-loot.md#opening-searches-and-starred-cases)
there are 20. Three of the eight stars hold high-tier guns and two hut
sites hold tier-1 guns. Nearby guns rise from two to four and the mean
nearest distance falls from 1,019 to 835. A separate 24 × 12 build of
seed 9 has 39 stars and goes from 71 to 91 guns in total.

## Trade-offs in the opening

The 35% star chance, tier 3/4/5 weights of 20/50/30 and two extra early
sites are playtest choices. Across each set of 16 arenas the adapter
repurposed 26 loose sites. The smaller maps traded 14 ammunition, ten
medical kit and two bandage drops. The larger maps traded 14 ammunition,
nine medical kit and three bandage drops. Each set used 11 roofed sites
and 15 in Ruins. Players still have to search rooms. The trial keeps the
site positions and the number of pickups.

## Two or three early sites

After [the wall escape change](../../18-bot-intelligence.md#escaping-the-hazard-wall-2251)
I reran the bot matches on stored arena 9. Each row uses match seeds 4217,
9, 1–8, 42, 17, 99 and 10 with the same planner build. Each match starts
with a fresh copy of the arena and its portal graph. The content 25 run
uses the arena at `e7ea5855`. The other two use `chain-live-18`.

Raising `searchLoot.starterLimit` from two to three on the same seed 9
layout changes one item. In Ruins, `item-6653` at (2304, 4728) becomes a
tier-1 rifle in place of 12 pistol rounds. The two-site items and containers
match the stored arena. Both site counts have identical containers.

The [mirror test](../../../tests/slow/tick-adapter-match.test.js) calls
`createGame` without a size, which gives it the 12,000-tick default. I
also passed `12x6` as the fifth argument to use the compact room's 7,200-tick
clock. Each run stepped to the end and counted the escape, cell charge
and spider grapple events.

Within each row, all 14 seeds gave the same counts on both clocks. The
last two columns give the closest the wall came to any exit at the end
of a match, in world units. Match duration varied between the clocks in
four of the 42 pairs.

| Content and early sites | Matches with escapes | Total escapes | Cell charges | Spider grapples | Closest gap, mirror | Closest gap, 12 × 6 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 25, original | 9/14 | 12 | 97 | 164 | 9,498 | 3,028 |
| 26, two | 13/14 | 18 | 115 | 77 | 7,446 | 1,008 |
| 26, three | 1/14 | 1 | 34 | 58 | 3,241 | 1,571 |

Keep two early sites. Match 4217 still ends with two escapes and eight
cell charges with two sites, and zero escapes and four charges with three.
Only match 3 had an escape with three sites. All 84 matches ended before
the wall came within 200 units of an exit. The [native scenarios](../../../rust/core/src/tick/bots/hazard.rs)
exercise that late start and the last hit of a held channel directly.

A third site costs a specific ammunition pickup on this layout. The
content 25 comparison also includes changes to bot routing, drafts and
[webs](../issue-2258/README.md). These counts describe bot matches on one
arena. They cannot estimate the balance of human matches.
