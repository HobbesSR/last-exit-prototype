# HUD and minimap palette comparison

The captures on the [visual queue](http://192.168.1.170:3000/corey/astra_test/issues/1939)
pair Signature Night with Sodium Graveyard on the same frame. Open the PNGs at
100%. The two HUD strips are 1280 × 265 crops from a 1280 × 800 desktop
viewport at DPR 1. The six maps are the native 260 × 124 canvas buffers.

## Fixture

Use the controller fixture in [client-controllers](../../../tests/client-controllers.mjs)
with the shipped content, game seed 4217 and the harness's generated map.
Use the first player and keep all actors. Give that player a pistol, SMG,
rifle and shotgun at tiers 1 through 4, dash and a two-of-three cell.
Place the hazard at 8% of map width. Draw the HUD over a flat palette line
color to isolate translucent edges. Camera, zoom and roof fades do not enter
this screen-space pass.

For the contestant, discover grid cells whose origins lie within 3500 units
of the player. For the gladiator, use the same position with full terrain
knowledge. For the spectator, clear the player ID and enable the directed
view without fog. Read the spectator canvas directly because the live
spectator view hides the player HUD. Change palette with the frame held.

## Review

Compare the selected stroke against the colored tier strip and check the
disabled ammunition chips. On each map, trace the perimeter across the
hazard and check that the amber hazard remains distinct from a charger.
The contestant's unknown terrain stays transparent. The other two maps
show the whole perimeter, with actor visibility determined separately by
[15](../../15-information-rules.md).
