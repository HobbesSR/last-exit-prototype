# 15. Information rules

What a viewer may know is a gameplay rule, not a rendering detail. F-09 and F-10
in [13](13-accepted-features.md) govern viewport-wide sight and remembered gates.
The mechanism that enforces these rules is in [24](24-networking-privacy.md).

The server uses a bounded potential radius for transport; it is not a rendered circular fog boundary.

The server sends each player the state that could become relevant within the configured visibility radius, plus revealed information. The client applies actual line of sight using the same shared obstacle geometry. Static terrain remains drawn and falls into shadow; actors, pickups, projectiles, and transient effects are withheld when they are not visible. A directed spectator/presenter feed permits omniscient viewing and must not be available to a player holding a slot. Its presentation also supports following in a player's sight (F-19); the mode and transition policy is in [24](24-networking-privacy.md). The dev view is the one deliberate exception: a development tool, offered only when the server is started with a `DEV_TOOLS` policy that permits it ([24.6](24.6-dev-view-and-directed-presentation.md#dev-view)), and then to a player as well. A server started without one offers it to nobody.

Only the viewer's own player record may include private inventory, ability timers and input acknowledgements ([24](24-networking-privacy.md)). Player projections exclude bot status, path state, RNG state and replay internals. A live projection may be narrower than the recorded frame but must never change values it does include. Tests must compare live projections against the recording field by field.

Camera coverage is capped at 2,400 x 1,600 world units, and the server's potential-visibility radius includes its diagonal plus a 250-unit margin. The sight polygon covers the viewport rather than imposing a circular cutoff. Obstacles conceal dynamic actors, including allies, except explicit gladiator sensor/scan reveals. Static geometry stays visible with shade. Gate memory is local historical presentation; authoritative collision uses actual gate state. This is not a production anti-cheat system: potential state and actual gates remain available to a modified client within the existing trust model.

## Gladiator stations and casts (#2223)

In [14.2](14.2-gladiator-overhaul.md), the lobby and personal HUD name the
kit's moves. Only the owner gets the bank, offers, build, weapon resources
and remaining cooldowns. Other players can read attack direction and active
tells on visible actors. An Ice hunter sees its own marks on a visible
target. Other viewers see the strongest stack. An ice shell shows a freeze
to anyone who sees the runner. Only the runner gets the exact thaw tick,
countdown and timing of each step down in their slow. A hidden target
cannot shorten an on-screen muzzle streak.

Everyone sees the active contestant count. In a pursuit match, each side
also sees every hunter's name, kit portrait and Active or Down state.
Only hunters see exact respawn countdowns, including those of their teammates
(Corey, 2026-12-31, #2256). The roster can show a distant hunter's identity
without revealing their position. See [wire 38](24-networking-privacy.md#hunter-status-and-spider-silk-wire-38-2256-and-2258).

Only the contestant a security camera just spotted sees its cone flash.
Even a nearby observer with a clear view of both sees only the hardware.
The origin must pass local effect visibility. The contestant's sight mask clips
the flash. The hunters' minimap mark follows the [match rules](14-match-rules.md#authored-hazards-1936).
On the hunters' minimap a revealed runner is a red point with small, expanding
squares until the reveal ends (#2257). Reduced motion holds a single square.
The spotted contestant keeps the ordinary self marker. Sight alone keeps the
usual contestant marker. Only an admitted spider can supply silk, and the
viewer sees the exposed part of the mesh independently of the moving spider.
Trap, spray, wave and security camera fields clip against the viewer's known
cover, including remembered gates.

A viewer sees the lamps only while the station is in sight (#2261).
An occupied panel, a recovery or an inbound trip can illuminate the
same pad. The lamps identify neither the hunter nor the destination
of a hunter standing there. [24](24-networking-privacy.md#station-lamps-turret-motion-and-coolant-wire-39-2261)
defines the projection.

The station map uses the known city outline and station locations, the chosen
route and the wall. Until departure the player still occupies the arena.
During a trip, the camera and minimap trace the route over terrain. The
traveller loses the dynamic view and gunfire cues, and other players lose
sight of the travelling body. The normal match announcements and bank still
advance. [24](24-networking-privacy.md#gladiator-projection-wire-36-2223)
defines the projection.

## Covers

A cover hides what is beneath it from an eye that is not revealing it. A concealed actor, item or case is not seen; static geometry is unaffected. The core holds every cover in one index (`Covers`, from `coverTables` in `shared/view.ts`). The two kinds differ in who they hide things from:

- **Roofs** (declared roofs, and buildings no roof declares) conceal their interior on a client only, in its world view and minimap, and only while it draws that roof closed. The fog query reports the roof over each point, and the client asks the test its drawing fades by (`roofReveal` in `public/covers.js`, [29.4](29.4-drawing.md#drawing-planes)). So an open doorway shows what is in line of sight as soon as the roof opens, before the player crosses the threshold. Discovery and bots ignore roofs: only walls, closed doors, crowns and range limit what they see inside. Corey, 2026-12-23 (#2185), "for now": bots were not going into buildings or seeing things, and items stayed hidden after the roof had opened. A roof is also the only cover that switches the camera to the indoor case.
- **Tree crowns** conceal from everyone (`Covers::conceals`: the fog query, discovery and bot sight) what lies under the crown (1.9 times the trunk radius) from an eye farther than `CANOPY_REVEAL_RANGE` beyond the crown's edge: the same reach at which the crown is drawn thinned ([29.4](29.4-drawing.md#drawing-planes)), so a player under a tree shows exactly when the crown over them starts to thin. Each crown conceals on its own; a point under two needs the eye near both. The trunk alone stays the collision and line-of-sight shape (Corey, 2026-12-14, after #1899 left crowns opaque on screen but transparent to the minimap and bots).

Each cover also fades on screen when revealed ([29.4](29.4-drawing.md#drawing-planes), `public/covers.js`): a roof to nothing, a crown to 38%. A new kind of covering joins as a cover kind, with its footprint, its reveal reach and its revealed opacity, rather than as another check at each site.

The pilot crane boom (#1974) adds a translucent drawing over the aisle.
All viewers retain normal sight underneath. Only the solid base blocks sight.
An active contestant sees TRUNK at a searchable car's visible rear within
case reach (#1978). A usable charger or extraction takes priority. A full
cell at a charger or an exhausted exit leaves the trunk available. Cases,
trunks, gates and manual pickups compete by distance. A visible solid prop
or closed gate blocking the spill suppresses the trunk hint. The client marks an
opened hatch once its rear has been seen open, with the car's open boot at full size.
The last observed trunk state stays in fog and beyond transport reach. A hidden
opening is learned only when the rear comes into sight. Bots learn the rear marker by
sight and approach from the usable side. They skip spills blocked by surveyed
terrain, remembered closed gates or visible props. See [27.2](27.2-tick-architecture.md).

Traps retain the hardware and pose last observed in sight. Hidden movement,
activation and spending do not update that observation. Re-sighting refreshes
the hardware, and seeing an old location empty removes its remembered pose.
Remembered hardware is shaded and frozen. Attack fields, fuse warnings and
spider silk require current exposure. A remembered spider body stays at its last
visible pose. A dormant spider's unseen body is never drawn. This presentation
memory belongs to the viewed player, map and forward playback history. A new
map, connection, camera cut or replay seek clears it. An omniscient view uses
current state and supplies no player memory.

Contestants know only the map geometry and features they have discovered (#275); gladiators have full map access. The contestant minimap reflects this by clipping terrain to discovered coarse cells and drawing stations, chargers, and exits only when discovered (#274), while gladiators and directed viewers retain full map access. The server authoritatively tracks coarse grid discovery (192 world units, 4x4 map cells) for every active contestant, sampling every 10 ticks staggered by player (`shared/discovery.ts`).

What is learned splits by kind (17.3 #16): **world geometry** is learned from the view window, so every coarse cell whose centre lies within the largest client viewport (2400 × 1600, `DISCOVERY_VIEW`) around the contestant is discovered, through walls and roofs; **dynamic state** (loot, and in time traps and interactables' state) needs line of sight. Chargers, stations and exits count as discovered once their grid cell is. Chargers, transit stations and every exit carry a beacon: each one's own cell is discovered from within 4,000 units (`BEACON_RADIUS`) regardless of walls and roofs, which reveals the landmark and not the way to it (#230). A live map has three exits (#1538), each with its own beacon, so a contestant discovers each exit separately.

Whether an exit is spent is an interactable's state: every client receives each exit's remaining slots (`exitSlots`, as gates' actual state, within the trust model above), but a contestant's own view shows an exit as spent only once it has seen it spent, and then remembers it, as with gates; the minimap marks it the same way. Contestant bots learn it the same way: a line-of-sight sample that sees an exit's pad records whether it is spent, as it records a door (17.8, Corey 2026-12-03), and a bot passes over only exits it has seen spent.

Discovery is private to each contestant, projected only in their own player projection via keyframe-then-changes deltas, and omitted from replay recordings where it can be reconstructed by a pure fold over recorded frames.

Blood decals (#1558 step 4, [14.1](14.1-equipment-and-loot.md#bleed-and-healing-loot-1558)) are dynamic state learned by line of sight and then remembered. The server sends blood landing within the potential-visibility radius; the client learns a landed decal when its spot is lit and keeps it, out of sight and out of reach, until the decal's `until` tick, the same rule the core removes it by. The memory belongs to the fogged view's subject and to time running forward: following another player, or seeking back in a replay, starts it empty (Corey: the client manages these memories, 2026-12-04). Like gate memory this is local presentation within the trust model above. A decal's age is perfect information: what is kept is where it lies and its ticks, and it is drawn in its colour at the current tick, never as last seen (17.8). Directed and unfogged views draw every landed decal. Contestant bots keep no blood memory (Corey, 2026-12-04). Before `content-19`, a gladiator bot follows only decals currently in line of sight and remembers only the one it follows. With blood search enabled (`content-19`, #1633 / #1625), gladiator bots discover both bleed and death decals by that sight test while each is at most half aged. They look on their staggered discovery interval and again when they investigate a decal, and keep an unfollowed decal in mind only until a chase, heard gunfire or a failed lead. Blood they saw a contestant shed is no lead ([14.1](14.1-equipment-and-loot.md#bleed-and-healing-loot-1558)). This is private bot knowledge, separate from the client's remembered decal presentation. Contestant bots still keep no blood memory.

## Hearing

Heard gunfire (#684, [14](14-match-rules.md#heard-gunfire)) is the one kind of dynamic information that passes walls and roofs, and it reveals an area, not an actor: a hearer learns the centre of the coarse discovery cell a shot came from, for a few seconds. It is private to the hearer, projected only in their own player projection (`heard`, each cue's cell centre and the ticks it was heard and fades), never in another player's record, and never in a directed, spectator or dev view, which, as with discovery, do not recreate a player's private history. Bots act only on cues they heard themselves (#685); a bot's remembered lead is private to it, like its remembered items, and is never projected or recorded. Cues themselves stay out of snapshots and recordings: a shot's projectiles and positions are recorded, so a reader can approximate the cues, but not exactly, since hearers' positions mid-tick are not.

### Proposed nearby sounds

**Real gait is part of the [listening trial](11.3-sound-bible.md#the-shutter-test).** Corey chose to let
other players infer speed or role from the rhythm ([17.3](17.3-product-gameplay.md) #34, F-30).
A faster walker covers a stride sooner. Over several steps a listener may even narrow down a hunter kit
or a Running gear upgrade. The public roster can help a listener guess which hunter that is. Keep the
actual timing for the walker and every admitted listener.

**Proposed reach and cover rules.** A runner who heals behind a shutter risks giving a pursuer an
opening. The pursuer risks giving away the approach. Try letting active players of either role hear
these actions through walls and roofs, even off screen. Use the same rule in sight. #2265 tracks the
decisions on cover, reach, spatial detail, bot reactions, captions and adoption.

| Action | Proposed reach in world units | What the listener learns |
| --- | ---: | --- |
| A walking contact by either role | Under 384 | A foot came down, when, roughly which side, close or farther away. |
| One pull of a health-kit wrap | Under 288 | A contestant is using a health kit. Only contestants can do this. Each pull carries the same coarse direction and distance as a step. |

Use committed body centres at the pulse tick. Under 192 units is close. Under 48 units use centre.
Otherwise, if the horizontal separation is at least half the distance, use left or right by its sign.
Use centre for the rest. Keep that bearing fixed for the short sound. A single game cell is 48 units.
The proposed reaches give a runner at 180 units/s about 2.1 or 1.6 seconds of straight travel from the edge.
They are tuning hypotheses. The much longer [gunfire ranges](14-match-rules.md#heard-gunfire) serve a different purpose.

Only the family, tick, side and band pass to this listener. Multiple contacts of one family on one side
in the same tick collapse to the closer band. Omit source IDs, role and loadout fields, surface, exact
positions, speed, health, progress and outcome. A listener can count pulls and guess when the kit will
finish. An interruption, a missed pull, leaving range and a completed kit can all leave the same gap.
Only the kit owner gets confirmation of a spend. These pulses grant no discovery, reveal, target, map marker
or durable tracking memory.

Both human and bot bodies make the sounds. Only human players receive them in the trial. Giving bots
another lead changes pursuit and needs its own [bot decision](18-bot-intelligence.md#nearby-sounds-2265).
Travel, loss of the active subject and a change of control cut off the previous listener.
Spectators, dev views and replays get only their own authorised presentation as described in
[25.1](25.1-match-audio.md#which-clock-and-which-listener).

Keep chargers, exits and station recovery private during the trial. Hearing an extraction pump through
a wall could locate a particular exit in use. A later listening test could try one indistinct motor
sound across all three, with the same protection for progress, destination and success. Doors, traps,
reloads, hunter attacks and projectiles gain no new through-cover exception from this proposal.

## Contestant bot knowledge

Contestant bots follow the same rule as people (#230). A bot decides from its discovery memory: chargers and each exit only once discovered. A charged bot heads for the nearest exit with a free slot that it has discovered, and explores while it knows of none, and cells and loot only as it has had them in line of sight (the visibility polygon out to 1,200 units, with [covers](#covers) concealing what is under them), sampled with discovery. It remembers a loose item or unopened case where it last saw it, including the case kind and orientation. It forgets the site once it sees that spot empty or sees that the case has opened. It may walk to a battery someone else has taken or a case that has since been pushed away. When it knows of nothing it needs, it explores the frontier of the cells it has *seen* (`memory.seen`), since a cell the view window has discovered may still hide loot. Each bot's memory is its own; bots share nothing. A bot also remembers each door as it last observed it, in line of sight or by trying it, and every cell its view window has covered, void or not (`memory.surveyed`). Production contestant bots plan with this knowledge ([22.6.2](22.6.2-knowledge-and-doors.md#knowledge-and-optimistic-planning)). The remembered items, cases, doors and cells, like discovery itself, stay out of snapshots, recordings and every projection. Gladiator bots keep full map access.
