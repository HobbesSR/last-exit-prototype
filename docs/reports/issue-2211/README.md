# Searching irregular districts

27 December 2026 · #2211, #1483 and #2209 · [42.99](../../42.99-region-pilots.md#searching-irregular-districts-2211)

## Reproduce the trial

Use `npm run dev:preview` for the combined game. Seed 9 at 12 × 6
has a hut at the west landing, a plant with no blind lane and a
shipyard with four through loads. Try the left room of the hut,
then the freight and the back rooms of the two city blocks.

The trial ran on Windows 11 Pro with a Ryzen 9 5900X, 64 GB RAM,
a GeForce RTX 3090 and Node 24.15. The measurements use the builders
at `5a48d2f8`, `types-76`, `content-22`, 48 units per cell,
eight contestants, three hunters, three exits and the experiments in
[22.3](../../22.3-server.md#region-playtests). The comparison starts at
the combined preview on `4c9b3adb`. Run the same measurement file over
that revision's generation and simulation modules for the previous game.
The new live placement version is `chain-live-13`. Select either control
on the new version to isolate the two changes. The final arguments are
decimal seeds.

At `f415ded1` the layout option also travels through delegated yards
when used alone. Rechecking all 12 irregular/standard controls and
the combined maps for seeds 1, 9, 33 and 47 gave identical regions,
drops, distances and approach results.

```sh
node tools/scavenging.mjs --approaches --bots --save test-results/search 1 9 11
node tools/scavenging.mjs --regular --standard --approaches 1 9 11
node tools/scavenging.mjs --regular --approaches 1 9 11
node tools/scavenging.mjs --standard --approaches 1 9 11
node tools/scavenging.mjs --macro --size 36 1 9 11 72
```

`--regular` keeps the previous tiles. `--standard` uses the old loot
budgets with the new clearance checks on stepped ground. Both use the
new live placement policy. `--base` selects the shipped library and builders. The
tool takes the same map through placement, composition and live item
creation. It rolls each closed case and trunk with its own id, labels,
schedule and map seed. A stack counts once. This measures potential
finds before other players arrive. It also records what contestants
actually held when `--bots` runs the match to completion.

## From the landing

Distances use the [portal planner](../../../tools/scavenging.mjs) with
straight segments between portals, rounded to cells. They estimate the
route a player could choose. Doors, turns around furniture, search time
and opponents all affect when the player can take the item. Count the
second weapon in a different region, so a second case beside the first
cannot fill in for another destination. Count a local group at its most
crowded weapon, including the centre and every other weapon within nine
cells. Exclude all arrival loot, including the previous free tools, from
these supply and distance measures. For a tool, start at the map entry.

### What changed across 24 matches

The previous preview and the combined trial each played 12 × 6 seeds
1–24. These are minimum / median / maximum counts per world, or distances
from all 192 start positions per version where labelled.

| Measure | Previous preview | Combined trial |
| --- | ---: | ---: |
| Batteries | 14 / 42 / 64 | 7 / 12 / 17 |
| Tools | 0 / 6 / 11 | 8 / 11 / 16 |
| Weapons | 28 / 40.5 / 57 | 14 / 20 / 26 |
| Largest local weapon group | 2 / 3 / 5 | 1 / 1 / 2 |
| First weapon, cells from a spawn | 15 / 64.5 / 129 | 11 / 25 / 37 |
| Next weapon region, cells from that spawn | 80 / 109 / 156 | 19 / 31 / 44 |
| Nearest tool, cells from entry | 39 / 136 / 244 on 23 maps | 21 / 85 / 128 |

One old map had no tool beyond the start. Away from arrival, 134 tool
rolls became 261, including 248 in starred cases and 13 in trunks.
Warehouses and their yards held 62, freight and compounds 47 each,
city blocks 41, car parks 31, works 17 and ruins 16. All 143 hut weapons
and 42 ruins weapons were tier I. Weapons of tiers IV and V fell from
523 to 178. Tier III batteries fell from 629 to 88. Ordinary medical
kits fell from 1,935 to 424 as rubble switched to common supplies.

**What bots picked up.** Count a contestant once per kind, on the
first tick they carried it. This includes arrival, which previously
held 192 tools and 43 weapons across the 24 maps. The trial put
neither there. At 20 Hz the first 30 seconds end on tick 600.

| Observation | Previous preview | Combined trial |
| --- | ---: | ---: |
| Matches with at least one armed contestant by 30 s | 17 / 24 | 21 / 24 |
| Contestants armed by 30 s | 22 / 192 | 26 / 192 |
| Contestants ever armed | 74 / 192 | 64 / 192 |
| Contestants who carried a battery | 130 / 192 | 105 / 192 |
| Contestants who carried a tool | 77 / 192 | 41 / 192 |
| Contestants who escaped | 37 / 192 | 42 / 192 |

Every match had at least one armed contestant eventually. The median
first weapon in a match moved from tick 100.5 to 165. The first tool
used to arrive on tick 5 in every match. This time the earliest was
tick 133 and three matches ended before a contestant took a tool.
Median duration rose from 4,085 to 5,048.5 ticks. A human can deliberately
choose the back room. Bots can pass it by or die before the detour.
Check that trade in play, especially for the last contestants to leave
the landing. Both the ground and the rolls change between these games.

### Isolating the changes

On seeds 1–12 at `chain-live-13`, compare both budgets on each layout.
The first two distances below are medians across 96 starts. Other
columns are medians across the 12 maps.

| Districts and loot | First weapon | Other region | Weapons | Largest group | Batteries | Tools |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Regular, standard | 88 | 118 | 39.5 | 3 | 42.5 | 18.5 |
| Regular, search | 100 | 125 | 19 | 1 | 13 | 12 |
| Irregular, standard | 26 | 34 | 40.5 | 3 | 40 | 25 |
| Irregular, search | 27 | 32.5 | 20 | 1 | 11.5 | 10.5 |

Changing the budget alone can lengthen the walk. The two searches
beside the landing shorten it and the room budgets break up weapon
groups farther in. The adapter also used to drop a loose tool roll
entirely. On the stepped maps with the standard budget, 191 of 202
loose tools came from depot supply rolls. The search budget replaces
that windfall with deliberate tool sites throughout the map.

### Checking more starts

Across 12 × 6 seeds 1–48, all 384 starting positions had two weapon
destinations. The closer was a hut 264 times and a ruin 120 times. Its
distance ran from 11 to 37 cells with median 25. The alternative ran
from 19 to 45 with median 31. Thirteen landings used the original
orientation of the new plan, 12 used the mews and 23 the court.
The 64 starts on the larger maps also had both destinations. The
longest first search there was 36 cells and the longest alternative 46.

## What fits on the ground

In the 48 small worlds the fraction of ground belonging to regions
with at least one cell missing from their bounding box grew from
594,333 of 1,617,408 cells to 1,090,980. Looking just at works,
depots, compounds, blocks, ruins and shipyards, 23 of 451 previously
had a return or cutout. All 484 do in the trial. On 24 × 12 and
36 × 18 seeds 1, 9, 11 and 72, the counts were 126 of 126 and
188 of 190. The coarse rectangle test in `--macro` found a usable
core in all those destination briefs.

A missing corner can be small. On the matched 24 small maps the median
share of a destination's bounding box outside its region grew from
0% to 28.7%. At least 15% lay outside for 7 of 229 old destinations
and 240 of 245 new ones. The number of different (width, height, area)
combinations rose from 24 to 79. This counts rotations separately and
treats two different outlines with the same three measurements as one.
For the paired map views use the following command twice, changing
`irregular` to `regular` and using a different output name.

```sh
node map/tools/cli.mts generate --seed 9 --mode game --zone-width 12 --zone-height 6 --exits 3 --contestants 8 --hunters 3 --cell-size 48 --shipyard-fences strong --plant-layout works --spare-ground laydown --depot-layout compound --hall-layout car-park --compound-layout complex --ruins-layout demolished --block-layout city --district-layout irregular --loot-profile search --rubble-skins mixed --vehicles full --png test-results/irregular-9.png --out test-results/irregular-9.json
```

That test missed a failure in the first build. Fourteen of the 117
small works could fit a court, yet the initial machinery rows cut
across the missing ground. Refitting the rows around continuous
fill restored those courts. On seed 33 at `plant@72,120`, a long
machine and the shortest service road also pinched off the second
road. Reopening the paired machine lanes and leaving the nearer
gate for the second door gave the court its exit. All 117 works
retained machines, a charging court and two roads.

### Placement attempts

The browser lobby drew seed 884406802 on a regular 12 × 6 map. All
50 original attempts stopped while fitting set pieces. Repeating the
seed on `4c9b3adb` gave the same failure counts by piece. The
new plans fit on attempt nine. With more streams the regular layout
fit on attempt 53 and the room worker delivered the map.

For a separate test of competing pieces, take seeds `15485863 × i + 1`
for `i` from 1 through 128. Use the live 12 × 6 parameters and record
attempt outcomes from [placement](../../../map/macro/src/chain/placement.ts).
The archive on #2211 includes the script and the observed outcomes.

| Layout | Successful fits | Median attempts | p95 | Maximum |
| --- | ---: | ---: | ---: | ---: |
| Regular | 128 / 128 | 6 | 21 | 32 |
| Irregular | 128 / 128 | 3 | 12 | 20 |

The [retry limit](../../51.3-placement.md) now allows 100 streams
when different set pieces compete for space. Fifty failures on the
same piece or 50 failed fills end the search. The original streams
run first in the same order. Saved layouts still give the same briefs.
Use `node tools/scavenging.mjs --base --macro 884406802` to repeat
the regular case, then drop `--base` for the combined trial.

### Comparable searches (#1483)

Each row uses the final accepted brief. Fill is the part left after
placement margins. Handed cells are unique cells entrusted to another
builder, included once in the parent total. The two candidate counts
are unique grid centres and midpoints in the reachable field that
clear a loose item or a starred case, before theme and spacing. They
can overlap. Count cases separately from loose items and count stars
within cases. The last column includes rolls from car trunks.

| Seed and region | Cells / fill | Handed | Sealed | Portals | Loose / star candidates | Loose | Cases (stars) | Trunks | Rolls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 9 `open@222,45` | 153 / 80 | 0 | 0 | 14 | 295 / 267 | 0 | 0 | 0 | 0 |
| 9 `hut@18,78` | 144 / 118 | 12 | 0 | 5 | 245 / 176 | 1 | 0 | 0 | 1 |
| 41 `open@252,108` | 513 / 438 | 0 | 0 | 15 | 1,338 / 1,199 | 2 | 0 | 0 | 2 |
| 9 `plant@225,78` | 504 / 467 | 0 | 0 | 6 | 703 / 587 | 2 | 0 | 0 | 2 |
| 9 `plant@114,66` | 594 / 522 | 0 | 0 | 12 | 901 / 680 | 3 | 1 (1) | 0 | 4 |
| 22 `compound@114,36` | 1,242 / 1,196 | 0 | 0 | 7 | 2,204 / 1,508 | 8 | 3 (2) | 0 | 11 |
| 9 `depot@192,90` | 1,368 / 1,248 | 0 | 0 | 22 | 2,899 / 2,571 | 5 | 2 (1) | 0 | 7 |
| 9 `shipyard@162,132` | 1,404 / 1,331 | 0 | 0 | 11 | 2,889 / 2,570 | 0 | 7 (2) | 0 | 7 |
| 1 `depot@156,96` | 1,440 / 1,353 | 0 | 0 | 16 | 2,423 / 1,953 | 5 | 2 (1) | 2 | 9 |
| 27 `cover@264,60` | 1,512 / 1,346 | 0 | 0 | 22 | 3,384 / 3,106 | 8 | 0 | 0 | 8 |
| 9 `block@156,96` | 1,692 / 1,607 | 0 | 194 | 14 | 2,562 / 1,925 | 9 | 4 (2) | 0 | 13 |

- The hut gave 8.3% of its land to a yard. The roof earned one weapon.
  The slightly larger open crossing could carry hundreds of overlapping
  footprints and still made more sense empty.
- In the larger crossing both finds were ammo. The similar-sized works
  had medicine and ammo. Its lanes ran through, leaving no sheltered
  place for the spare. The other works had a blind lane, a battery and
  a starred tool case.
- In cover, five ammo stacks and three bandages reward moving through.
  In the shipyard, entering seven different loads yielded two tools,
  three guns and two ammo stacks. The similar-sized depot put a spare
  at the dock and a gun and tool inside. The other depot's trunks added
  a tool and a bandage. The building budget alone misses that extra pull.
- The block spent 194 cells on sealed interiors. Its 11 premises
  supported two tool cases and three weapon finds in total. Count the
  searchable rooms when deciding whether to add another case. The
  [trial guidance](../../17.8-loot-rework.md#trial-density-guidance-1483-awaiting-review)
  leaves quantities with the builder.

### Getting to the item

`--approaches` tries a contestant-radius walk from a portal with
doors open, accounting for sealed ground. For loose items it walks to
the centre. For a case it also places the other cases, then looks for
a reachable position within interaction range, with clear sight and
the right roof. This samples approach angles. It is stricter than
checking a clear floor cell alone. A loose pickup can share the space
a movable case would have to vacate. Car trunks use their host car's
separate interaction and spill checks.

Checks on the stepped layouts caught a tight corner in seed 33's
`rubble@117,132`, a case on an isolated roof fragment in seed 47's
`ruins@78,54` and an arch in 36 × 18 seed 11's `compound@330,108`.
The last two could leave the player on the wrong side of the roof
boundary. The builder now keeps those approaches clear. The corner
also exposed a gap in the diagnostic route search, covered by a
short swept turn in [20.10](../../20.10-portal-cords.md).

Using the regular layouts and standard budget on seeds 1–12 the route
probe missed 190 loose sites, all in rubble. Each switch on its own
cleared the probe on those seeds. The stepped layout with the standard
budget also exposed two complexes where a case could block its neighbour
on seeds 2 and 4. Reserving separate rooms fixed both approaches.

The combined run checked seeds 1–48 on the small size and 1, 9, 11
and 72 at each larger size. Every region with loot ran the approach
probe. It reached all 12,240 loose sites and 2,171 cases. No map
reported a broken portal promise. All 163 works had machinery, a
charger and two service roads.

| Size | Regions | Loose sites | Cases (stars) | Trunks | Rolls | Works |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 12 × 6 | 18,794 | 6,619 | 1,054 (509) | 606 | 8,279 | 117 |
| 24 × 12 | 6,308 | 1,907 | 360 (159) | 200 | 2,467 | 23 |
| 36 × 18 | 14,339 | 3,714 | 757 (313) | 324 | 4,795 | 23 |

## Art review (#2209)

The reference art is `1cb3b62a` and the redraw is `428f11e0`. Both use
the renderer from #1742. For the contact sheets use the scene at
`99bd570d` for both, including the access key and the throwable counts.
The Forgejo comments carry the original captures and the script that
substitutes the earlier SVGs and salvage recipe. Use 1920 × 1080, DPR 1,
with the production WebGL scene.
The search sheet uses a staged layout, seed 1, no fog, both roles
and the real pickup, case and prop drawings.

```sh
node tools/scale-survey.mjs --search --zoom 1.12 --roofs
node tools/scale-survey.mjs --search --zoom 0.5 --roofs
node tools/scale-survey.mjs --search --palette sodiumGraveyard --zoom 1.12
node tools/scale-survey.mjs --search --palette sodiumGraveyard --zoom 0.5
node tools/scale-survey.mjs --search --zoom 1.12 --vision achromatopsia --roofs
node tools/scale-survey.mjs --search --zoom 1.12 --vision deuteranopia
node tools/scale-survey.mjs --regions 2 --types compound,hut,ruins --zoom 1.12 --preview
node tools/scale-survey.mjs --regions 9 --types block,depot,shipyard,hut,ruins --each 1 --zoom 1.12 --preview
node tools/scale-survey.mjs --regions 9 --types ruins,block --zoom 1.12 --roofs --preview
node tools/scale-survey.mjs --regions 9 --types plant --at 225_78 --preview --zoom 0.8
node tools/scale-survey.mjs --regions 9 --types hut --at 18_78 --preview --zoom 1.12 --eye 0.5,0.5
node tools/scale-survey.mjs --regions 9 --types hut --at 18_78 --preview --zoom 1.12 --eye 0.28,0.49
node tools/pickup-capture.mjs
```

The signature sheet holds the roofs shut with `--roofs`. Without
that switch, the directed, unfogged camera reveals interiors. In the
two eye views the contestant has normal fog and roof reveal. The
pistol in the left room appears only on the second approach.

In a local Chrome match on seed 9 at 1440 × 900, DPR 1, I started at
(540, 3900) with an empty inventory. I used the movement keys to walk
east, through the north door and into the hut's left room. The firearm
prompt appeared by tick 220, 191 ticks after the initial screenshot,
including two stops for pictures. E took the tier I pistol. I then
placed the contestant beside a starred case in the block. Opening it
put a tool on the floor. Taking it gave the contestant two concussion
grenades. This checks the prompts and the actions. The distances above
come from the map.

### Reading the sheet

Compare the box, car and approved rubble first, then the finds on the
same ground. The [prop sheet](../../11.2.1-loose-props.md#low-piles)
uses a single outlined mass with a few patches. Giving every tin a
stripe or every scrap its own rim made a shelf or heap as busy as
several pickups together. The redraw groups the stock and lets bare
wood show through the looted versions. The laydown stacks retain their
large straps and broad faces.

At the [outside and directed scales](../../11.2-art-bible.md#one-pen-per-view),
the wire repeats less often and the broken eave has fewer teeth.
The wall ends, gate leaves and torn roof still describe different
edges. The cell now tips and the medical case stays level. The two
grenades have different outer profiles alongside the shield. Inspect
the [single-ink test](../../11.2.4-pickups-and-weapons.md) before
using colour, charge or stack marks to tell them apart. The actor and effect
references are [11.2.5](../../11.2.5-actors.md) and
[11.2.6](../../11.2.6-effects.md). Check the contestant's hands and
the item prompt against the quieter furnishings in the play captures.

### Drawing cost

Run sequentially on the same machine.

```sh
npm run brief -- bench:client --seconds=8 --prebuild --location=crowded --viewport=1280x720 --dpr=1 --tile-build
```

On seed 4217 the observer at (8076, 5460) saw two of eleven actors at
1.12×. The first comparison timed the 35 tile builds at 270.5 and
318.8 ms. To check the difference I ran four more pairs, reversing
the order each time. The benchmark flagged contention in old run 1
and new run 4. The archive on #2209 includes all runs.

| Stationary view, median of the three uncontended repeats each | Before | After |
| --- | ---: | ---: |
| Frame p95 over the final 300 frames | 16.9 ms | 16.9 ms |
| Frames over 50 ms | 2 | 2 |
| Mean `render.draw` | 1.02 ms | 1.05 ms |
| `render.draw` p95 | 1.7 ms | 1.8 ms |
| Time for 35 tile builds | 262.8 ms | 263.8 ms |

Build totals ranged from 244.7 to 293.7 ms before and 229.3 to
303.0 ms after. The large gap in the first comparison did not recur
at the median.

To check the costly transitions, I repeated the search scene in the
real renderer three times per revision in alternating pairs, old/new,
new/old, old/new. Use the same viewport and DPR. Pan from (−300, −80)
to (+320, +80) relative to centre in 100 frames. Zoom from 1.12× to
0.5× over 75 frames. Follow the contestant with fog, change signature
to sodium graveyard on frame 5 and leave follow on frame 28 of 80.
Zoom back to centre over 75 frames. Move the actors and camera for 160
frames. Let each cache settle before starting the next leg. Times below
include a synchronous WebGL finish after each step. They measure the
work of each step separately from the monitor refresh interval.

| Median of three runs | Builds | Total build ms, old / new | Step p95 ms, old / new | Steps over 50 ms, old / new | Peak textures / megapixels, both |
| --- | ---: | ---: | ---: | ---: | ---: |
| First view | 36 | 153.6 / 152.5 | 12.6 / 15.2 | 1 / 1 | 36 / 8.6 |
| Pan | 5 | 4.1 / 4.8 | 2.6 / 2.7 | 0 / 0 | 41 / 10.0 |
| Zoom out | 60 | 105.4 / 107.6 | 51.2 / 51.8 | 5 / 5 | 84 / 14.3 |
| Follow and restyle | 70 | 102.2 / 101.9 | 14.4 / 13.6 | 1 / 1 | 60 / 3.3 |
| Zoom in | 59 | 183.8 / 190.1 | 52.5 / 51.0 | 7 / 7 | 92 / 13.7 |
| Warm motion | 0 | 0 / 0 | 1.1 / 1.1 | 0 / 0 | 27 / 8.4 |

Zoom is the expensive step in both scenes. The zoom-in counts above
50 ms were 7, 8, 6 before and 7, 5, 7 after. Both settled at 27
textures totalling 8.4 megapixels. Texture area measures the retained
tile images. Driver allocations and other game memory are outside it.

### Calls for Corey

- At 1.12×, can you read stocked, sparse and raided furniture behind
  a pickup? At 0.5×, do the remaining patches keep the openings clear?
- Does the wider spacing of the wire still say fence, with the gap
  between gate leaves easy to find? Does the torn eave read as a
  broken roof beside a snapped wall?
- Do the three salvage heaps sit with the low rubble? The plain
  cream chunk marks an upright obstacle. Does it need a skin too?
  The pale cable reel with a red hub can read as a target.
- In the unlabelled 12 px strip, can you distinguish the tilted cell,
  handled medkit, shield, concussion and explosive shapes? Check the
  ordinary colour view for cell capacity, remaining charge, tool
  stack counts and the medkit cross.
