# 11. Product intent

Last Exit is an asymmetric top-down escape game. Many contestants move through a
large, elongated diamond arena while a small number of gladiators hunt them. A
left-to-right hazard forces the whole match forward. Contestants are trying to
reach a small number of extraction places; gladiators are trying to claim kills
and improve their kits.

The first milestone is a playable proof of the pursuit-and-escape loop. It is
successful when a player can understand the space, make route and information
decisions, outplay or be outplayed by another role, and explain the outcome
afterward through a perfect replay. The prototype should test route choice,
pursuit, concealment and escape scarcity before investing in progression or
monetization. The working title is provisional.

## Premise

Contestants cross a large arena while gladiators attempt to eliminate them. A
hazard advances from left to right and threatens both roles. The arena is an
elongated diamond, narrow at entry and exit and broad through its middle. Only a
few contestants can escape.

Contestants gain power from environmental equipment. Each contestant death earns
every gladiator a choice of kit upgrades at a station under the
[pre-alpha design](12.1-gladiator-kits.md#the-cost-of-a-kill).
Contestants are smaller and faster. Gaps that
admit them physically exclude gladiators. Gladiators compensate with tracking,
abilities and a private transport network.

## Spatial and control intent

- "Tiles" means composable, procedurally generated map sections. It does not mean
  a visible square grid, grid movement or narrow grid corridors.
- A section chooses a layout and generates continuous geometry inside it: open
  yards, depot structures, cover clusters, access checkpoints and bypasses.
- The live map spans several camera views. Players cannot see all gameplay at once.
- Solid obstacles occlude vision. The server sends a bounded potential-visibility
  projection and the client resolves exact sight. The sight polygon fills the
  play-area viewport while retaining obstacle occlusion for dynamic entities.
- Keyboard movement is independent of mouse aiming. Mouse buttons fire toward the
  pointer.
- Touch uses independent movement and aim/fire sticks, with separate ability and
  interaction controls.

## Presentation target

The prototype's playful arena presentation is a baseline, not the target. The
accepted art direction is a derelict urban battleground presented with the dramatic color and visual energy of an extravagant 1980s action spectacle ([11.1](11.1-world-and-art-direction.md)), preserving clear
silhouettes, readable equipment and obvious interactions. Zombs Royale remains a
handling and inventory reference. The accepted target includes ramps, playable
roofs and overlapping floors on discrete collision planes; their navigation and
transition rules remain future work. See [11.1](11.1-world-and-art-direction.md) for world design, nocturnal urban art direction, palettes, theatrical lighting, and validation criteria, [13](13-accepted-features.md) F-01 and
F-04 for status, and [16](16-deferred.md) for what is postponed.

The [sound bible](11.3-sound-bible.md) proposes how that street and the broadcast should sound
in play, with a listening test for following a runner by ear.

## Bots and learning

Players can jump straight in. Nobody is expected to learn every mechanic in a ten-minute
match, or to survive more than a minute in their first matches. Outside sources and explicit
out-of-game help explain the mechanics and their nuances for players who would rather not
work them out by playing.

Bots fill matches and keep the general shape of the gameplay in place. Within the
intelligence they have, they play as competitively as they can, and they are never weakened
just so players can beat them. Parity with humans is not required: a bot may exceed a human
in some respects and fall well short in others. What each mechanic would need from them is tracked in [18](18-bot-intelligence.md),
and no entry there is a mandate ([17.8](17.8-loot-rework.md#bots-and-learning-2026-11-28)).

## Loops

Moment to moment: assess nearby cover, choose a route, collect or spend a
resource, evade or confront a threat, and advance. Across matches: change role or
kit, try a different section arrangement, and learn from the replay.

Replayability should come first from different human pursuits, constrained
information, generated route opportunities and scarce escapes. Later progression
should unlock gladiators and contestant perks, and should reinforce those choices
only after the core match proves worthwhile. Packs, stickers and pre-match
modifiers remain ideas, not implemented systems.
