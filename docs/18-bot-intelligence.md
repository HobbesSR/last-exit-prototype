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

## Loot rework (#1431)

From [17.8](17.8-loot-rework.md) and F-03, F-06 and F-21 to F-25 in [13](13-accepted-features.md).

| ID | Mechanic | Intelligence | Without it | Weight | Cost | Status |
| --- | --- | --- | --- | --- | --- | --- |
| B-01 | Containers (F-24) | Remember seen containers and treat them as loot sites; open them. | Bots arm only from naked spawns and drops, and fights thin out. | Critical | Low: extends item memory and search | Built (#1468) |
| B-02 | Four slots plus a tool slot (F-06, F-21) | When a bot without a battery pursues one with four occupied ordinary slots, it drops the first non-firearm or empty firearm it cannot reload, falling back to the last ordinary slot. During battery pursuit the bot skips opportunistic loot when it has one or fewer free ordinary slots. A bot carrying a battery keeps it for charging and extraction. | Bots drop or skip batteries and cannot escape, or hoard junk. | Critical (battery); Useful (the rest) | Low | Implemented in `content-13` (#1462), pending default activation (#1463) |
| B-03 | Batteries in charges; three exits (F-03) | Charge a battery, pick a free exit, channel there. | No bot escapes. | Critical | Low: extends today's cell, charger and exit goals | Partial (#1538): in `content-16` a bot holds still through its channel and heads for the nearest discovered exit it has not seen spent; it learns spent exits by sight, as doors (15). In reach of a charger it can start a channel for any carried battery below capacity (#1585). Gladiators goalkeep every free exit from the live slots (full information, 15). |
| B-04 | Channelling (F-22) | Channel only when no threat is in sight; retry after an interruption. | Bots channel under fire and never finish. | Useful | Low | Built (#1538): a threat is a gladiator or a contestant that attacked the bot, not a rival that is merely close (contestants share chargers). In sight, a contestant bot starts no channel (its E names a non-channel target or is not pressed); once clear it presses E again. A channel already held is finished while firing at the threat (Corey, 2026-12-03). |
| B-05 | Exit stealing (F-03 LR11) | Notice a charged exit nearby and take it. | Stealing happens only between humans. | Flavour | Medium | None |
| B-06 | Bleed and cures (F-23) | Seek a cure or heal when bleeding badly. | Bots bleed out from survivable wounds. | Useful | Low: like seeking any item | Built, default in `content-17` (#1558 step 6): bleeding badly is health less pending bleed below the medkit line (Corey, 2026-12-04); the kit is channelled only with no threat in sight; a bandage in sight nearby is sought. |
| B-07 | Blood trails (F-23) | Gladiators follow fresh blood they can see. | Hunters ignore a cue humans use, which favours human contestants. | Useful | Medium: a short-lived lead, like heard gunfire | Built, default in `content-17` (#1559): the freshest decal in sight at most half aged; investigated decals end the lead; sight and sound outrank it (Corey, 2026-12-04). Contestant bots ignore blood (Corey). |
| B-08 | Burn (F-23) | Weigh reduced max health when choosing fights. | Bots fight on with no headroom. | Flavour | Low | Built, default in `content-17` (#1558 step 6): an opportunist burnt below 75% of its base maximum plays cautious; it still answers attacks. |
| B-13 | Fire (F-23) | Route around known flame traps and fire for the burn they deal. | Bots walk through fire and lose maximum health. | Flavour | Medium: bots avoid no trap today | None (Corey chose not to build it in #1558 step 6) |
| B-09 | Tier colours and starred cases (F-12, F-24) | Prefer a better weapon over one in hand; detour for a starred case. | Bots keep their first weapon. | Useful | Low | Built (#1468). Reload and refill eligibility use the weapon's tier parameters. In `content-weapons-1`, SMG fire uses a shorter engagement range than rifle fire (#1522). |
| B-10 | Tools (F-21) | Use the carried tool at a sensible moment. Each tool is its own entry when designed. | Tools sit unused in bot hands. | Useful per tool | Per tool | None |
| B-10 (grappling hook) | Mobility | Choose a reachable geometry anchor and reel when it makes useful progress. | An aim into nearby or obstructed geometry can waste the cooldown. | Useful | Per tool | Human activation in the first experiment (#1582). Bot use is pending. |
| B-10 (stun pulse) | Close-range control | Pulse when nearby opponents can be stunned long enough to escape or follow up. Keep enough battery charge for planned transit or extraction. | Poor timing spends charge that could support an escape without controlling an opponent. | Useful | Per tool | Human activation in `content-tools-3` (#1586). Bot use is pending. |
| B-10 (dash) | Mobility | Dash along a clear movement line to retreat when hurt, outrun the hazard wall, or close mid-range distance. | Dashing blindly into walls or enemies wastes the 6 s cooldown. | Useful | Per tool | Early candidate in `content-tools-4` (#1587): dashes along clear 120-unit movement lines when hurt in combat, near the hazard wall, or closing in. |
| B-10 (throwables) | Ranged burst, control & displacement | Throw throwing stars on clear line of sight at medium-to-long range; lob explosive/concussion/flashbang grenades toward enemies beyond self-blast radius (or behind cover edges) when clear of self-harm and allies. | Blind close-range throws blow up or stun the bot itself or waste finite stack units into walls. | Useful | Per tool | Human activation in `content-tools-5` (#1588); contestant bots suppress the blind `input.skill` trigger while holding a throwable tool. Bot use is pending #1589. |
| B-11 | Battery-powered interactables (F-03) | Spend a charge on a gate or hazard when it opens a route. | Bots ignore optional routes. | Flavour, unless a route requires one | Medium | None |
| B-12 | Reserve ammo and reloading (#1487) | Reload from reserves and seek nearby compatible loose ammo or observed ammo canisters when a carried firearm's family has reserve room, including with full slots. | Bots run dry and abandon usable firearms, thinning sustained fights. | Useful | Low: extends B-01 and existing nearby loot | Active in `content-14`. In `content-weapons-1`, rifle and SMG use the same automatic reserve (#1522). |
