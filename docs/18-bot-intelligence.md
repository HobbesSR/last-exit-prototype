# 18. Bot intelligence register

What bots would need to know or do to play each mechanic sensibly. This is a register,
not a backlog. **No entry is a mandate.** It exists so that low-hanging fruit and
critical omissions are visible when choosing bot work, without requiring bots to match
real human play (Corey, 2026-11-28, [17.8](17.8-loot-rework.md#bots-and-learning-2026-11-28)).

## What bots are for

Bots fill matches and keep their general shape in place: contestants explore, arm, fight,
take damage and try to escape, and gladiators hunt. With whatever intelligence they have,
they play as competitively as they can. They are never weakened just so players can beat
them. Parity with humans is not required: a bot may outdo a human on some dimensions and
fall well short on others ([11](11-product-intent.md#bots-and-learning)). An entry describes
what bots would need to play a mechanic. It never describes a handicap.

Bots follow the same knowledge rules as players ([15](15-information-rules.md)). Their
current behaviour and tuning are in [14](14-match-rules.md).

## Reading an entry

- **Without it:** what a match looks like if bots lack the intelligence.
- **Weight:**
  - *Critical* means that without it the match's shape breaks for everyone. Examples:
    no contestant ever escapes, or bots stall in a spot humans must pass.
  - *Useful* means bots look clumsy but the match still holds its shape.
  - *Flavour* means only an observant human would notice.
- **Cost:** a rough guess at effort. *Low* reuses something bots already do.
- **Status:** *none*, *partial* or *built*, with the issue or content set that built it.

Weights and costs are agent estimates unless the entry says otherwise. A mechanic's
issue adds or updates its entries when the mechanic is designed. The issue still
decides independently whether to build any of them.

## Nearby sounds (#2265)

The [trial](15-information-rules.md#proposed-nearby-sounds) lets human players hear the steps of both
roles and the wrapping of a contestant's health kit. Bots make the same sounds but receive neither cue.
Their existing [gunfire leads](14-match-rules.md#heard-gunfire) use a different rule.

| ID | Mechanic | Intelligence | Without it | Weight | Cost | Status |
| --- | --- | --- | --- | --- | --- | --- |
| B-18 | Nearby steps and wraps (F-30, #2265) | Use the same coarse side, range band and rhythm a player gets to approach a likely heal or avoid a nearby walker. Let a lead expire quickly. Require sight to target anyone. | A human can hear a bot approaching or healing behind a shutter. A bot misses that warning or opportunity. | Useful | Medium, weigh short-lived directions against existing goals without a known source position | None. Bot responses need a separate decision. |

## Keeping movement goals stable (#1618)

- A gladiator that loses sight of its target pursues the last visible position for up to 60
  ticks. It gives up within 24 units of that point or when the flat planner finds no route.
  A placement or warp clears the last visible position. A visible opponent takes priority
  immediately, and attacks still use current sight.
  Portal legs keep their forward progress across region seams ([22.6.3](22.6.3-bot-adoption.md)).
- A contestant keeps its nearby loot target while it is eligible and no higher-ranked loot
  appears. It initially seeks loot less than 210 units away and at most 60 units behind it.
  In `content-27` those limits apply when choosing new loot. A detour around a wall can
  leave that window without losing the chosen goal. The stall timeout still applies.
  Earlier sets extend each limit by 30 units once a target is chosen.
- After investigating gunfire, a contestant ignores another nearby cue within 500 units
  if the last cue was at most 60 ticks ago. A distant lead can still take over.
- A contestant flees from the nearest visible gladiator within 170 units. With no visible
  gladiator inside that radius, it can still steer around the one it was fleeing from if it
  remains visible within 260 units and the next 90 units of its intended heading would take
  it back inside the danger radius. The detour checks for walls and gates and accounts for
  the advancing hazard.

## Escaping the hazard wall (#2251)

With `hazardEscape` enabled since `content-26`, both roles give escape priority when
the wall overtakes them or comes within 200 units. They keep escaping until they
are more than 400 units ahead. Escape interrupts charging and healing and takes
priority over fighting, loot and recovery. A runner can still dash ahead along a
clear escape line. Gate interactions name a usable gate explicitly.

Extraction counts as escape. A runner with a charged battery keeps a viable exit
channel, counting only the time left. Otherwise it heads for the nearest viable
exit it has discovered and hasn't seen spent (B-03). In reach of an open exit,
it names the exit when pressing E, even beside a charger. The threat rule still
applies (B-04). A runner can fire while finishing a channel.

Each tick the runner checks the trip and the [channel](14-match-rules.md#power-cells)
against the match clock and the advancing wall. It estimates walking time along
its route, using a straight line for any unplanned part. It counts wall hits on
the way and at the spot where it will stand, with its current health, shields,
projector charging and pending bleed. A lethal hit on the completion tick beats
the claim ([27.2](27.2-tick-architecture.md#apply)). If the runner cannot finish
alive by the last tick, it tries another exit or heads for safe ground.

The bot holds a safe-side destination and follows the existing tile planner around
buildings and through usable gates. Emergency searches can start immediately and
share the ordinary per-tick expansion allowance. A definite failed endpoint tries
another safe-side cell or known triangle. Contestants use their own surveyed cells
and remembered doors, with the normal optimistic hypothesis for unknown ground
([22.6.2](22.6.2-knowledge-and-doors.md)). Gladiators retain full map access.
While a search is pending, an obstructed destination keeps the bot waiting for a
route. The advancing wall can move its destination farther ahead. If the map has
no reachable safe ground, the bot retains its escape goal and retries.

## Visible dangers (#2261)

With `botAvoidance` (`content-27`), contestants keep their route but steer around
visible mine triggers and blasts, warning and firing jet cones, active spiders,
hazard areas and the close range of a deploying or raised turret. They compare
the next eight ticks of incoming turret fire with their proposed movement.
They can sidestep a leading shot without abandoning the battery or exit.
The steering samples the next 96 units and checks candidate moves against
surveyed ground, remembered gates and solid geometry. It favors progress
around an idle threat. A live warning or incoming hit can justify backing out.
Escaping the closing wall takes priority.

An incoming shot can delay a new channel. A runner already charging compares
the hits it expects before completion with its shield and health after bleeding.
It moves for a lethal shot or a live area threat. Staying for a survivable hit
lets it finish where the gun fires more often than a channel can complete.
See [14](14-match-rules.md#traps) for the hazard timings and
[22.6.4](22.6.4-dynamic-overlay.md) for movement around other contestants.

## Spider silk (#2258)

Contestants look for a short clear detour around visible spider mesh and its trip
strand. The local detour uses surveyed ground and remembered gates, and falls back
to the original path when no clear short bypass is available or the bot is already
on the mesh. Hazard escape and immediate flight retain priority. Gladiators ignore
silk. A web is considered for this steering only while its defining points are in
sight, including cover and obstacle concealment. The local search considers up to
the eight nearest visible webs.

## Gladiator kits (#2223)

These estimates describe what a bot match would need to exercise the
[pre-alpha matchups](12.1-gladiator-kits.md#balance-checks) in F-26 through F-29.
See [17.9](17.9-gladiator-kits.md#passives-and-remaining-kits-2026-12-30) Q25.

| ID | Mechanic | Intelligence | Without it | Weight | Cost | Status |
| --- | --- | --- | --- | --- | --- | --- |
| B-15 | Kit combat | Aim the stream and manage heat, spend frost, save a close shot for the reel, or step to line up a slam. Steer committed moves until they end. | A bot using generic melee cannot demonstrate pursuit, counterplay or the cost of missing. | Critical | High, per kit | Partial in [14.2](14.2-gladiator-overhaul.md#pursuit). Hunters cast all three moves. They release a hot stream for a vent card, spend frost, lead a tow line from consecutive sightings and step into lunge range. At glove range the Brawler looks for a wall directly behind the runner or to either side. Both the hook and gloves respect windows. Predicting a runner’s next turn remains open. [31.2](31.2-benchmarks-and-timing-tools.md#gladiator-playtest-2223) covers the open-lane tests. |
| B-16 | Hunter stations | Weigh a detour to spend banked drafts or heal against an active chase and the wall. Select useful cards, including combinations, and account for travel time. | A hunter can finish the match with zero upgrades or channel under fire. | Critical | Medium, extends transit planning | Partial in [14.2](14.2-gladiator-overhaul.md#deaths-and-drafts). Finish a chase before detouring to spend drafts or heal. Follow fresh sounds or blood past a distant station when above half health with fewer than three drafts. Each pilot looks for two complementary pairs. Prefer a new partner for an owned upgrade, then the lowest rank, then a kit card, then offer order. Travel time and current opposition could inform future choices. |
| B-17 | Contestant counterplay | Use visible tells and cover to bait a miss, break a tether, wait out frost or dodge a committed charge. Exploit weapon tier and an injured pursuer when deciding whether to fight. | Matches can overstate the power of a telegraphed attack. | Useful | High, per threat | None |

## Loot rework (#1431)

From [17.8](17.8-loot-rework.md) and F-03, F-06 and F-21 to F-25 in [13](13-accepted-features.md).

| ID | Mechanic | Intelligence | Without it | Weight | Cost | Status |
| --- | --- | --- | --- | --- | --- | --- |
| B-01 | Containers (F-24) | Remember seen containers and treat them as loot sites; open them. | Bots arm only from naked spawns and drops, and fights thin out. | Critical | Low: extends item memory and search | Built (#1468) |
| B-02 | Four slots plus a tool slot (F-06, F-21) | When a bot without a battery pursues one with four occupied ordinary slots, it drops the first non-firearm or empty firearm it cannot reload, falling back to the last ordinary slot. During battery pursuit the bot skips opportunistic loot when it has one or fewer free ordinary slots. A bot carrying a battery keeps it for charging and extraction. | Bots drop or skip batteries and cannot escape, or hoard junk. | Critical (battery); Useful (the rest) | Low | Built, default since #1463 (implemented in `content-13`, #1462) |
| B-03 | Batteries in charges; three exits (F-03) | Charge a battery, pick a free exit, channel there. | No bot escapes. | Critical | Low: extends today's cell, charger and exit goals | Partial (#1538): in `content-16` a bot holds still through its channel and heads for the nearest discovered exit it has not seen spent; it learns spent exits by sight, as doors (15). In reach of a charger it can start a channel for any carried battery below capacity (#1585). Gladiators goalkeep every free exit from the live slots (full information, 15). |
| B-04 | Channelling (F-22) | Channel only when no threat is in sight; retry after an interruption. | Bots channel under fire and never finish. | Useful | Low | Built (#1538): a threat is a gladiator or a contestant that attacked the bot, not a rival that is merely close (contestants share chargers). In sight, a contestant bot starts no channel (its E names a non-channel target or is not pressed); once clear it presses E again. A channel already held is finished while firing at the threat (Corey, 2026-12-03). |
| B-05 | Exit stealing (F-03 LR11) | Notice a charged exit nearby and take it. | Stealing happens only between humans. | Flavour | Medium | None |
| B-06 | Bleed and cures (F-23) | Seek a cure or heal when bleeding badly. | Bots bleed out from survivable wounds. | Useful | Low: like seeking any item | Built, default in `content-17` (#1558 step 6): bleeding badly is health less pending bleed below the medkit line (Corey, 2026-12-04); the kit is channelled only with no threat in sight; a bandage in sight nearby is sought. |
| B-07 | Blood trails (F-23) | Gladiators follow fresh blood they can see. | Hunters ignore a cue humans use, which favours human contestants. | Useful | Medium: a short-lived lead, like heard gunfire | Blood tracking became default in `content-17` (#1559). `content-19` (#1625) adopts #1633: gladiators follow the freshest bleed or death decal in sight, count it investigated from a distance, then search nearby. Since 2026-12-23 they ignore blood they saw shed and do not go back to old leads. Sight, sound and fresh blood can interrupt the search. Contestant bots ignore blood (Corey, 2026-12-04). Rules in [14.1](14.1-equipment-and-loot.md#bleed-and-healing-loot-1558), knowledge rules in [15](15-information-rules.md). |
| B-08 | Burn (F-23) | Weigh reduced max health when choosing fights. | Bots fight on with no headroom. | Flavour | Low | Built, default in `content-17` (#1558 step 6): an opportunist burnt below 75% of its base maximum plays cautious; it still answers attacks. |
| B-13 | Fire and environmental hazards (F-05, F-23) | Avoid visible traps and incoming fire while pursuing an objective. | Bots walk through warnings or stay exposed to lethal hits. | Useful | Medium | [Local avoidance](#visible-dangers-2261) in `content-27`. |
| B-09 | Tier colours and starred cases (F-12, F-24) | Prefer a better weapon over one in hand; detour for a starred case. | Bots keep their first weapon. | Useful | Low | Built (#1468). Reload and refill eligibility use the weapon's tier parameters. In `content-weapons-1`, SMG fire uses a shorter engagement range than rifle fire (#1522). |
| B-10 | Tools (F-21) | Use the carried tool at a sensible moment. Each tool is its own entry when designed. | Tools sit unused in bot hands. | Useful per tool | Per tool | Built for dash (#1587), stun pulse and throwables (#1589), and shield projector (#1603). `tools::wants_tool` limits pickup to an empty tool slot or a matching throwable stack. With manual tool pickup (default since `content-20`, #1741, #1788) bots nominate such a tool through E instead of walking over it. The core would let a nominated tool swap out the held one, but bots never nominate one for that. Grappling hook use (medium priority) needs anchor reach and progress evaluation. Tool-for-tool swaps are low priority. |
| B-10 (grappling hook) | Mobility | Choose a reachable geometry anchor and reel when it makes useful progress. | An aim into obstructed geometry can waste the cooldown. | Useful | Per tool | Human activation in the first experiment (#1582). Bot use and pickup are pending (medium priority); contestant bots suppress the blind `input.skill` trigger while holding it. |
| B-10 (shield projector) | Passive defence | Seek and pick up the projector into an empty tool slot (by walking over it, or by E under manual tool pickup, #1741) only when total carried battery charge exceeds the one-charge extraction reserve. An equipped projector powers only while charge remains above that reserve. | Bots would spend their extraction reserve on passive defence or carry a projector that cannot function. | Useful | Per tool | Built (#1603). Contestant bots suppress `input.skill` while holding the passive tool. A crack that leaves only the reserve charge disables the projector. Restoring a spare charge starts its normal wind-up. |
| B-10 (stun pulse) | Close-range control | Pulse when nearby opponents can be stunned long enough to escape or follow up. Keep enough battery charge for planned transit or extraction. | Poor timing spends charge that could support an escape without controlling an opponent. | Useful | Per tool | Built (#1589): pulses when a non-stunned visible enemy is inside `STUN_PULSE_RADIUS - 4.0` and carried cell charge exceeds `EXTRACTION_RESERVE` (1); saved otherwise or when the enemy is already stunned. Witness: `a_stun_pulse_spends_only_spare_charge_on_an_enemy_inside_it`. |
| B-10 (dash) | Mobility | Dash along a clear movement line to retreat when hurt, outrun the hazard wall, or close mid-range distance. | Dashing blindly into walls or enemies wastes the 6 s cooldown. | Useful | Per tool | Built, default in `content-18` (#1587, #1590): dashes along a `swept_clear` 120-unit movement line when hurt in combat, near the hazard wall, or closing in; saved when obstructed (e.g. windows) or out of triggers. Witness: `contestant_bot_with_dash_uses_it_to_rush_ahead_of_hazard_wall`, `contestant_bot_skips_dash_through_window_and_suppresses_shot_when_retreating_with_dash`. |
| B-10 (throwables) | Ranged burst, control & displacement | Throw throwing stars on clear line of sight at medium-to-long range; lob explosive/concussion/flashbang grenades toward enemies beyond self-blast radius (or behind cover edges) when clear of self-harm and allies. | Blind close-range throws blow up or stun the bot itself or waste finite stack units into walls. | Useful | Per tool | Built (#1589): throwing stars fire on clear sight within range when no rival contestant is in the line; grenades throw when `grenade_reach` lands within `0.75 * blast_radius` of the target with clear sight to landing and target, clear of self-blast after walking advance and clear of other active contestants (concussion grenades also require `threatened`). Saved otherwise or when count is 0. Witnesses: `a_grenade_is_thrown_to_burst_on_an_enemy_and_saved_when_it_would_hurt_the_wrong_body`, `a_star_is_thrown_on_a_clear_line_and_saved_with_a_rival_in_it`. |
| B-11 | Battery-powered interactables (F-03) | Spend a charge on a gate or hazard when it opens a route. | Bots ignore optional routes. | Flavour, unless a route requires one | Medium | None |
| B-12 | Reserve ammo and reloading (#1487) | Reload from reserves and seek nearby compatible loose ammo or observed ammo canisters when a carried firearm's family has reserve room, including with full slots. | Bots run dry and abandon usable firearms, thinning sustained fights. | Useful | Low: extends B-01 and existing nearby loot | Active in `content-14`. In `content-weapons-1`, rifle and SMG use the same automatic reserve (#1522). |
| B-14 | Explosive barrels (#1739) | Shoot an intact explosive barrel when a visible enemy is within blast range and self/allies are clear; move away from an ignited barrel. | Bots ignore barrel traps and stand next to lit barrels. | Useful | Low: reuses blast-clearance checks from B-10 | Built (#1847), default since `content-20` (#1788) with region placement in `types-72` (#1656): when explosive barrels are enabled in a match, armed contestant bots shoot an intact visible barrel when a visible enemy stands inside `0.85 × blast_radius` with a clear blast line and both self and other active contestants are clear of the blast; both contestant and gladiator bots steer away from visible ignited barrels whose fuse is counting down (interrupting channels when in danger). Witnesses: `contestant_shoots_intact_barrel_when_enemy_is_in_blast_and_self_is_clear`, `bots_flee_away_from_ignited_barrel`. |
