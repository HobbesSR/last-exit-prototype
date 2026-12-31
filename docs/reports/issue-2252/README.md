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

A trial with three early sites left no escape on the whole-match witness
(arena 9, match 4217). With two, the match ends with two escapes and
eight cell charges. The original witness passes with its original seed
and assertions. As a check on that choice, I also ran the bot-only tick
loop from [the mirror test](../../../tests/slow/tick-adapter-match.test.js)
to completion with match seeds 4217, 9, 1–8, 42, 17, 99 and 10. Both
versions use their own stored arena 9 with its attached portal graph.

| Build | Matches with escapes | Total escapes | Cell charges | Spider grapples |
| --- | ---: | ---: | ---: | ---: |
| `e7ea5855` arena, content 25 | 9/14 | 12 | 97 | 164 |
| `chain-live-18` arena, content 26 | 13/14 | 18 | 115 | 77 |

This comparison includes bot routing, drafts and the [new webs](../issue-2258/README.md)
on a single arena. It cannot isolate the effect of gun availability or
estimate the balance of human matches.
