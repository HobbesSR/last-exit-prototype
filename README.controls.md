# Playing Last Exit

[Join](README.md#join-a-match) · [Host](README.md#host-and-play) · [Contestants](#how-do-i-get-out) · [Gladiators](#how-do-i-catch-a-runner) · [Controls](#match-controls) · [Replays](#replays) · [Diagnostics](#performance-diagnostics)

## How do I get out?

1. **Find a battery.** The game also calls it a power cell. Walk over it with a free inventory slot. If you’re full, select something you can leave behind and press `E` or tap the hand button to swap.
2. **Get one charge.** At the lightning bolt, press `E` or tap the hand button once. Stay still for three seconds until **CHARGING** finishes. One charge is enough to escape, even if the battery can hold more.
3. **Head east.** At an unused exit, interact again and stay still while **ESCAPING** fills. Each exit takes one contestant. If someone finishes first, look for another green arrow.

![Contestant at a charging station. The yellow progress bar is halfway full and the battery in slot 2 still reads zero.](media/charging.png)

*Watch the bar below the clock. The battery in slot 2 gains a charge only when the bar fills.*

**Why did the bar disappear?** You lose progress if you move, even when someone else pushes you. A stun or losing reach also stops the bar. Get back into position and interact again. You can aim, shoot and take damage while charging. [Power cells and exits](docs/14-match-rules.md#power-cells)

## How do I catch a runner?

Look for runners where they have to stop. At a transit station, press `E` or tap the hand button, then choose **Upgrade**, **Recover** or **Travel**. Travel shows the stations and takes a moment to arrive. Look for stations ahead of the wall. [Stations](docs/14.2-gladiator-overhaul.md#recovery-travel-and-return)

| Pick a gladiator kit | Fire | `Left Shift` or the ability button | `Q`, the ultimate |
| --- | --- | --- | --- |
| Pyromaniac | Hold for a flamethrower. Let it cool before it overheats. | Boost forward on a jet. | Run inside a ring of fire. |
| Ice hunter | Hold Frost spray to slow runners. Three marks freeze them. | Fire a long-range Ice spike. Shatter a runner you froze for an instant kill. | Send Cold front through a lane to freeze runners as the wave reaches them. |
| Hook | Fire a close-range breach gun. | Launch a line that reels a runner in. Press again to cut it. | Reel in faster and reload with each catch. |
| Brawler | Tap to jab, or hold to charge a heavy punch. | Sidestep. | Make up to three long lunges. |

The Ice hunter's spray and spike share a coolant tank. Each spray pulse costs 10%. A spike costs 30% and has a 3.4-second cooldown. Pause fire to refill at 10% per second after weapon recovery. Refill pauses during transit. [Ice hunter details](docs/14.2-gladiator-overhaul.md#pursuit)

When a contestant dies, you earn an upgrade to pick. [All the moves](docs/14.2-gladiator-overhaul.md)

Eliminated gladiators keep their upgrades and come back at a safe station after a countdown. [Roles and counterplay](docs/12-player-requirements.md#roles-in-the-current-prototype) · [Hook](docs/14-match-rules.md#hook-profile-446) · [Redeployment](docs/14.2-gladiator-overhaul.md#recovery-travel-and-return)

## Match controls

During play, open **Arena menu** in the upper left for recent events, the arena link, replays and lobbies. Fullscreen sits beside the minimap. Press `Esc` to close the menu.

| Action | Keyboard and mouse | Touch |
| --- | --- | --- |
| Move | `WASD` or arrow keys | Left stick |
| Aim | Point the mouse | Right stick |
| Fire, melee or use the selected item | Hold the left mouse button | Push the right stick |
| Interact with a gate, pickup, charger, exit or station | `E` | Hand button |
| Use a contestant tool | Either `Shift` key | Ability button |
| Use a gladiator’s signature ability | `Left Shift` | Ability button |
| Use a gladiator’s ultimate | `Q` | Ultimate button |
| Toggle fullscreen | `F` | Fullscreen button |

### Equipment

| Action | Keyboard and mouse | Touch |
| --- | --- | --- |
| Select an item | `1`–`4` | Tap a slot |
| Move, swap or merge | Drag between slots, or `M` then the destination number | Drag between slots |
| Drop an item | Drag it onto the arena, or `G` for the selected slot | Drag it onto the arena |
| Reload a contestant weapon | `R` | **Reload** |
| Drop a whole ammo reserve | Click its ammo chip | Tap its ammo chip |

These are the default controls. Some older presets have six ordinary slots (`1`–`6`) or disable reloading. [Match rules](docs/14-match-rules.md#equipment-and-inventory)

**Why did I walk past a gun?** Use `E` or the hand button to take it. A gun fills the first free ordinary slot or replaces your selected item if all four are full. Walk over loose ammo to refill reserves. With compatible ammo, firing an empty gun starts a reload. Keep holding fire to resume shooting. [Reloading](docs/14.1-equipment-and-loot.md#reloading)

**Where did my tool go?** Tools have their own slot marked `Shift`. Interact to pick one up. A different tool replaces yours and leaves the old one on the ground. Matching throwables can top up a stack. The shield projector works automatically. [Tool pickup](docs/14.1-equipment-and-loot.md#tool-pickup)

**How do I stop bleeding?** Walk over a bandage while bleeding. It stops bleeding immediately and takes no slot. To restore health too, select a medkit and use the fire control. Stay still for three seconds to heal up to 40 HP and stop bleeding. Starting a medkit interrupts charging or escaping. [Healing](docs/14.1-equipment-and-loot.md#bleed-and-healing-loot-1558)

**Can I give someone an item?** Drop it beside you. You have to wait one second to collect it again. Other contestants can take it immediately. [Inventory gestures](docs/14.1-equipment-and-loot.md#inventory-controls)

## Replays

Open **Replays** (the clapperboard) and choose a saved match. During play, find it under **Arena menu**. The room creator can also end a match early to save it.

- Pause or resume with `Space`, scrub the timeline, or change playback speed.
- Pick an actor to follow. Toggle fog with `V` to compare their view with the whole arena. Try it just before a runner turns a corner. [Sight and concealment](docs/15-information-rules.md)
- Select a diagnostic marker to jump back before the event, or download the archive. The host stores recordings under `replays/`. Gaps mark frames the recorder had to skip to keep play moving. [Recording limits](docs/26-recording-contract.md#bounded-recording)

## Spectating and in-match dev view

**Present a live match.** From the room owner’s browser console, run `window.arenaSpectate()`. This opens an unfogged spectator view with a three-second delay. The spectator has no control over the match. [Spectator privacy](docs/24-networking-privacy.md)

**Inspect a running game.** On a server with dev tools enabled, choose **Arena menu → Dev view** or press the backquote key to step out of play. You can also open `?room=<id>&dev` on that server. This view shows the arena in real time.

| In dev view | Action |
| --- | --- |
| Pan and zoom | Drag or use `WASD`. Scroll to zoom. Press `0` for the whole arena. |
| Follow an actor | Click them or use **Camera focus**. Press `V` to toggle fog and `Esc` to stop following. |
| Take a bot’s place | Follow an active bot and choose **Take over bot**. You inherit its position, health and gear. A bot takes your former seat. |
| Move an actor to the cursor | Press `T` for the followed actor, or for your own actor if you stepped out and have nobody selected. |
| Pause or resume the room | Press `Space`. |
| Open the developer portal | Click the wrench to open the [labs](README.authoring.md#browser-labs-catalog) in another tab. |

## Performance diagnostics

If a live match stutters, capture the slowdown while it’s happening.

1. Press `P` to open the profiler and keep playing for at least ten seconds. On touch devices, add `?profile=1` to the URL before joining. If the URL already contains a `?`, append `&profile=1` instead.
2. Press `B` or choose **Arena menu → Flag lag here** at the worst point. This marks the replay.
3. Open **Replays → Download performance diagnostics** while it’s still slow. This saves a sanitized JSON report with frame times, packet gaps, viewport, renderer and actor counts. After the match, download the replay too.

[Capture procedure](docs/42.2-runtime-performance.md#capture-procedure) · [Benchmarks](docs/31.2-benchmarks-and-timing-tools.md) · [Host another match](README.md#start-a-game)
