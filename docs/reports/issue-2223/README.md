# Gladiator playtest and visual review

Use the commit named in the [#2223](/corey/astra_test/issues/2223) capture
comment. The target set is
[`content-gladiators-1`](../../14.2-gladiator-overhaul.md). Run from the
repository root with the current core built. Put local output in
`test-results/issue-2223-kit-art/`. The issue carries the captures.

## In the client

```powershell
npm.cmd run core:build
$env:GLADIATOR_HUD_CAPTURE = '1'
npm.cmd run brief -- test:set client:gladiator-hud --browser
node tools/gladiator-art-capture.mjs
```

- `kit-preview`, `station`, `travel`, `live-upgrades`, `flamethrower`,
  `afterburner` and `respawn` use a 1440 × 900 Chromium page in a real
  room. Use the stored seed 9 arena with its eight contestant spawns and
  three hunters. The witness controls the positions, shooter and match timing.
  The room ID and exact presented tick can vary.
- `upgrades` and `combo` use a 900 × 700 page with deterministic station
  data. The second hand follows Second pass. Expand that pick to see its
  effect alongside two matching offers. The same page shrinks to
  568 × 320 for `station-landscape` after selecting a destination.
- For `live-large`, use [14.2's launch steps](../../14.2-gladiator-overhaul.md#play-a-match)
  with the 24 × 12 seed 9 layout at 1440 × 900. Take the first hunter seat
  as Brawler, start with bots, aim east and press Q, R and fire. Capture
  the first lunge when Hammer run shows two remaining charges. This uses
  the generated map and the full roster. The server runs the room in a worker.
- `hook-reload` uses the stored seed 9 arena with match seed 2. Choose Hook,
  take Feed pawl from the first draft at the eastern station and fire each
  barrel as it becomes available. With one rank, a barrel takes 19 ticks.
  Once an empty gun's reload outlasts the 12-tick shot cooldown, the meter
  uses that 19-tick interval. In `hook-reload.json`, `remaining` counts
  reload ticks and `cd` counts shot recovery ticks. On all 40 sampled
  frames with both chambers empty, the bar's rendered width fraction
  matched `1 − max(remaining, cd) / attackTotal` to three decimal places.
- `kits-<tick>-<zoom>-<vision>` uses a 1120 × 620 WebGL scene with names
  hidden. Seed 4217, four hunters, eight contestants, two walls and cool
  lighting over the right half. Read Pyromaniac and Ice hunter across the
  top, Hook and Brawler below. Compare tick 1 at rest, 2 opening fire,
  5 and 11 in pursuit, 16 during overlap, 20 at impact and 149 after
  expiry. The outside camera uses 1.12. Check 1.288 inside, 0.5 directed,
  0.2 distant in grayscale and the 1.12 red-green deficiency simulation.
  The later frames include ordinary motion and casualties from the staged
  encounter.

## Headless games

[31.2](../../31.2-benchmarks-and-timing-tools.md#gladiator-playtest-2223)
describes the driver and fields. The matches step at 20 game ticks per
second, independent of wall time. These results measure the chosen matchups
and bot policies. The open-field duels are from `da98757c`. After the
[wall join fix](#sliding-past-a-join), all 480 pursuits, 322 wall placements
and seven repeat launches matched their `da98757c` results byte for byte.

```powershell
$results = 'test-results/issue-2223-kit-art'
$seeds = '9,4217,87,122,203,1,2,3,4,5'
node tools/gladiator-playtest.mjs duels $seeds "$results/close.json" 200 12
node tools/gladiator-playtest.mjs duels $seeds "$results/far.json" 420 12
node tools/gladiator-playtest.mjs duels $seeds "$results/mid.json" 200 6
$tools = @{
  stars = 'throwing-star'
  flash = 'flashbang'
  grenade = 'explosive-grenade'
}
foreach ($name in $tools.Keys) {
  node tools/gladiator-playtest.mjs duels $seeds "$results/${name}-close.json" 200 12 $tools[$name]
  node tools/gladiator-playtest.mjs duels $seeds "$results/${name}-far.json" 420 12 $tools[$name]
}
foreach ($gap in 180, 325, 420) {
  node tools/gladiator-playtest.mjs pursuits $seeds "$results/pursuit-$gap.json" $gap
}
node tools/gladiator-playtest.mjs slams 9 "$results/slams.json"
node tools/gladiator-playtest.mjs hunts 9,4217,87,122 "$results/hunts.json"
```

### Standing and fighting

An unarmed contestant or a shooter with a full magazine and three magazines
in reserve stands in the open and aims at the hunter every tick. Repeat with
pistol, SMG, shotgun and rifle. The tier 5 stress cases add one tool. A
projector with a three-charge battery and 25 ticks to warm up gives a 100 HP
target 50 points of shielding. In separate trials the shooter takes five
throwing stars, three flashbangs or three explosive grenades, throwing on
cooldown while shooting. Cover, dodging and missed shots can change the result.

The hunter closes to use fire and Q. Hold R in reserve. A second identical
shooter enters at the same separation on the tick after the first kill. The
hunter keeps heat, health, ammunition and cooldowns. Each fight ends after
eight seconds or a death. A win requires a living hunter. The last column
averages remaining HP across **all** first fights, including losses, as a
percentage of each hunter's maximum. It excludes shield. Tick counts measure
time to resolution, at 20 ticks per second.

| Gap | Picks | Contestant | Won first | Won both | Mean first fight (ticks) | HP left |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 200 | 0 | Unarmed | 40/40 | 40/40 | 39.0 | 100% |
| 200 | 0 | Tier 1 | 160/160 | 70/160 | 39.0 | 54.4% |
| 200 | 0 | Tier 5 | 130/160 | 0/160 | 37.8 | 25.5% |
| 200 | 0 | Tier 5 + projector | 0/160 | 0/160 | 53.0 | 0% |
| 200 | 6 | Tier 5 + projector | 587/640 | 149/640 | 50.1 | 42.4% |
| 200 | 12 | Tier 5 + projector | 640/640 | 595/640 | 33.4 | 75.4% |
| 420 | 0 | Unarmed | 40/40 | 40/40 | 53.0 | 100% |
| 420 | 0 | Tier 1 | 160/160 | 10/160 | 53.0 | 41.4% |
| 420 | 0 | Tier 5 | 120/160 | 0/160 | 51.8 | 8.5% |
| 420 | 0 | Tier 5 + projector | 0/160 | 0/160 | 56.5 | 0% |
| 420 | 12 | Tier 5 + projector | 640/640 | 557/640 | 46.7 | 67.7% |

The next table uses tier 5 weapons and full throwable stacks. Fresh and
Twelve picks count hunters who beat the first shooter. The last three
columns describe the twelve-pick fights.

| Gap | Tool | Fresh | Twelve picks | Won both | Mean first fight (ticks) | HP left |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 200 | Throwing star | 0/160 | 640/640 | 365/640 | 19.8 | 58.5% |
| 420 | Throwing star | 0/160 | 640/640 | 137/640 | 31.9 | 44.4% |
| 200 | Flashbang | 90/160 | 640/640 | 608/640 | 26.1 | 79.4% |
| 420 | Flashbang | 0/160 | 640/640 | 138/640 | 75.5 | 47.1% |
| 200 | Explosive grenade | 130/160 | 640/640 | 640/640 | 19.8 | 84.9% |
| 420 | Explosive grenade | 0/160 | 640/640 | 528/640 | 31.9 | 67.2% |

The nine runs contain 1,160 trials each, including repeated controls.
The table shows each control once. The ten seeds vary offers. Identical
scripted fights can repeat across seeds. Treat the counts as coverage of
these situations. Player win rates need human playtests.

The tick between opponents carries no new hunter input. Four six-pick
Pyromaniacs fighting the shielded SMG user reached that tick hot with
Second pass. At `cf658536` the gap spent the vent. Now the boost timer
shortens on the next explicit release. On seed 122 with the first-column
strategy, the cooldown falls from seven ticks to six on tick 63 and the
hunter releases on 64, then boosts on 65. All four used the boost one tick
later. Only their second fight's damage received changed in this run.

The driver earns each draft from an actual death and spends it at a station.
It chooses the first column, the largest HP gain, the first kit card, or a
kit-specific sequence favouring paired unlocks. At 200 units with twelve
cards, every strategy beat all 160 first shooters. Favouring paired unlocks
averaged 24.8 ticks for the first fight and won both 152 times. Always taking
the largest HP gain averaged 49.9 ticks and won both 138 times. Those choices
also change damage and sustain, so this compares builds as a whole.

All 5,120 twelve-pick builds beat the first equipped shooter. Of those,
3,568 beat the second. To isolate weak combinations, take the rows with
12 cards where none of the [station pairs](../../../shared/gladiator-cards.ts)
is complete. This leaves 84 trials per tool and distance, covering all four
kits. All 672 beat the first shooter. Just 7 of the 84 unpaired builds
facing throwing stars at 420 units beat both.

Starting farther away favours the Ice hunter. With twelve picks at 420
units it beat both shielded shooters in 158/160 trials. The Brawler managed
88/160 in the same lane, with no wall nearby for a slam. Against throwing
stars at that distance the Ice hunter accounted for all 137 two-shooter
wins. A rivet can hit from the starting line. The other hunters have to
close the gap while taking fire. Those matchups put the most weight on
finding cover and deciding when to recover.

### Catching a runner

The live bot planner controls the fresh hunter, with the ultimate ready. A
contestant runs east for up to ten seconds, either straight or on alternating
diagonals. A diagonal leg lasts 15 to 22 ticks, depending on seed. Half the
runners return fire with a tier 1 pistol. The other half are unarmed.
The table counts living hunters who finished the runner, across all 40
trials per kit and distance.

| Kit | 180 units | 325 units | 420 units |
| --- | ---: | ---: | ---: |
| Pyromaniac | 40 | 40 | 40 |
| Ice hunter | 40 | 40 | 40 |
| Hook | 40 | 28 | 3 |
| Brawler | 40 | 40 | 38 |

The straight run caught a Brawler that would walk behind a faster target
outside lunge range. It now steps across the gap and lets the dash carry
it into range before spending a lunge. Hook estimates flight time from
two visible positions. The long approach still gives runners a way out.
At 325 units Hook caught all 20 straight runners and eight of 20 weaving
runners. At 420 a sprint can carry the target beyond the end of the line.
The open field gives the fire jet a clear path and leaves few ways to
shake the Ice hunter once marked.

Keeping the wave's marks on a simultaneous Shatter brought the Ice
hunter closer in all 20 weaving pursuits that began at 180 units.
On seed 9 Shatter spent two marks on tick 12 and the wave left three.
The closest approach before the kill went from 96.7 to 54.8 units.
The runner still fell on tick 48. The winners and fight lengths held
across all 480 pursuits.

### A wall as a second hit

For each of 161 wall positions a fresh Brawler charges a punch 70 units
from a stationary runner. Both aim lines hit on tick 14 for 60 damage.
The wall is beyond the runner, perpendicular to the straight punch.
The second aim line is 0.55 radians off centre. Each column shows the
runner's HP after the launch and any impact.

| Runner centre to wall | Straight | Off centre |
| ---: | ---: | ---: |
| 16 | 0 | 4.0 |
| 60 | 0 | 20.1 |
| 90 | 11.4 | 30.2 |
| 120 | 23.2 | 40 |
| 150 | 40 | 40 |

Stepping the wall back one unit at a time exposed a sampling error at
the boundary between physics substeps. The [braking rule](../../29.1-physics-design.md#hunter-contact-material-2223-1973)
now gives a continuous run of 124 straight and 93 oblique impacts from
the nearest wall out. A more distant wall never costs more HP in this
sweep. The 46 lethal straight hits all credit the Brawler.

For a second launch into the same face, extract `repeat-slams.mjs` from
the capture ZIP into `test-results/issue-2223-kit-art/` and run
`node test-results/issue-2223-kit-art/repeat-slams.mjs`. On seed 9 the
runner starts with 400 HP to survive both punches and impacts. After
the first slam, walk away from the wall for zero to six ticks, stop,
then take a second full punch. Repeat each follow-up on a fresh runner
at the same position. The gap measures the retreat from the resting
contact position. Damage includes the 60-point punch.

| Gap (units) | Second hit at `cf658536` | Second hit now | Fresh runner now |
| ---: | ---: | ---: | ---: |
| 0 | 60 | 114.6 | 114.6 |
| 6.3 | 60 | 114.6 | 114.6 |
| 12.6 | 60 | 112.2 | 112.2 |
| 18.9 | 60 | 109.9 | 109.9 |
| 25.2 | 60 | 107.5 | 107.5 |
| 28.4 | 107.5 | 107.5 | 107.5 |
| 37.8 | 102.8 | 102.8 | 102.8 |

### Sliding past a join

The test field uses seed 9 and a wall at x = 700 from y = 26 to 1076. Start at
(660, 200) and hold aim at the angle shown from the wall normal. Compare
one wall with two pieces meeting at y = 500 and then with 100-unit pieces
starting at y = 26. Afterburner runs until y exceeds 1050 or 60 ticks
elapse. Hammer run gets a press every seven ticks for 25 ticks. The table
shows HP lost. The first three columns use `da98757c`.

| Move and aim | One piece | Two pieces | 100-unit pieces | Fixed, all three layouts |
| --- | ---: | ---: | ---: | ---: |
| Afterburner 50° | 4.48 | 8.03 | 23.57 | 4.48 |
| Afterburner 60° | 0 | 12.01 | 86.05 | 0 |
| Afterburner 70° | 0 | 18.46 | 143.04 | 0 |
| Afterburner 80° | 0 | 11.63 | 97.20 | 0 |
| Hammer run 70° | 0 | 11.51 | 42.53 | 0 |

Across both moves and all four angles, final positions on the three
layouts differed by at most 0.049 world units, on Hammer run at 50°.

The [solver](../../29.1-physics-design.md#hunter-contact-material-2223-1973)
drops a covered corner before its diagonal normal can brake motion along
the wall. Moving the first approach across the join at 22 angles gave 814
jet trials. A second sweep varied the position of a contestant launched
by a full punch at eight angles. On `da98757c`, the slam count or damage
differed from a single wall in 375 of 814 jet trials and 81 of 360 launches.
Thirteen runners died on the split wall alone. Both sweeps now match
the single wall in every trial.

On the generated 24 × 12 seed 9 map, 1,039 pairs of boxes have 1,997 flush
faces with both pieces at least 40 units long. Copy each pair into an
empty field and approach its shared face at 70°, starting 20 units off
the face and 30 units before the join. The first sample of 25 horizontal
and 25 vertical joins went from 50 slams to zero. For the full set, run
each distinct combination of orientation, side, lengths and thicknesses
once. All 487 layouts crossed the join with the same positions and HP as
the continuous controls over three ticks. This isolates the two pieces.
The full hunts below include the rest of the city.

In a separate field a contestant switched a door on tick three. Closing
it completed the face and let the hunter slide. Opening it exposed the
next wall end and caused one slam. Both paths matched runs with the door
in its final state from the start. Across ten rotations of a convex polygon
wall, the hunter took zero damage. Travel along the face matched within
`1e-6` world units. Clearance varied by up to 0.081 units between the
layouts. The difference first appeared over 200 units before the join.

Extract `gladiator-wall-joins.zip` from #2223 under `$results` as defined above.
Run the first two commands on `da98757c` with `before` and `baseline.json`
in place of `after` and `after.json` to reproduce the earlier measurements.

```powershell
node "$results/seam-trials.mjs" after
node "$results/seams/probe.mjs" "$results/seams/after.json"
node "$results/seams/map-joins.mjs"
node "$results/seams/variants.mjs"
```

### Full hunts

Run four 24 × 12 maps with 15 contestants, three gladiators and three exits.
On each seed play all four ways of leaving one kit on the bench. All seats
use the live bot planner. The 16 games after the wall join fix ran for
140,784 ticks in total. The median match lasted 7 minutes 23 seconds of
game time.

| Seed | Eliminated | Escaped | Stranded | Damaging wall hits on contestants |
| ---: | ---: | ---: | ---: | ---: |
| 9 | 55 | 5 | 0 | 0 |
| 4217 | 55 | 5 | 0 | 4 |
| 87 | 49 | 10 | 1 | 1 |
| 122 | 47 | 10 | 3 | 2 |
| Total | 206 | 30 | 4 | 7 |

Compared with `da98757c`, nine game summaries changed and four games
had different escape counts. On seed 9 one game gained an escape and
another lost one. Seed 87 went from seven escapes to ten, 53 eliminations
to 49 and zero stranded to one. It also recorded one fewer contestant
slam. Repeating the hunts command with only seed 87 reproduced all four
game summaries exactly. The solver change affects movement before damage,
so a different route can change later fights.

Four matches used all three exits. Two ended with no escapes. Of 206
eliminations, hunters earned 165. All causes together gave the 48 hunter
seats 618 drafts. They picked 545 cards and had 73 drafts left at match end.
The driver checks every hunter's balance in each game. The median time to
the first pick was 81.7 seconds and the median final build had 11 cards.

| Kit, 12 games each | Kills | Deaths | Signature casts | Ultimates | Trips | Picks | Bank left |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Pyromaniac | 43 | 14 | 45 | 31 | 47 | 138 | 19 |
| Ice hunter | 49 | 6 | 52 | 38 | 42 | 140 | 17 |
| Hook | 27 | 2 | 59 | 29 | 40 | 134 | 19 |
| Brawler | 46 | 4 | 105 | 32 | 37 | 133 | 18 |

All 48 hunters picked between eight and 14 cards and completed at least
one of the two pairs their [bot policy](../../../rust/core/src/tick/bots/gladiators.rs)
favours. Of those, 44 got a pair in their first five picks. The Ice hunter
led on kills and Hook secured the fewest. The Pyromaniac died most often.
Wall impacts were rare in open play. The seven recorded hits include
every source of launch. These are the first comparisons to revisit with
human players. The
[bot register](../../18-bot-intelligence.md#gladiator-kits-2223) describes
how the pilots choose fights and what the contestants currently know.
