# 25. Pacing and rendering

[25.1](25.1-match-audio.md) proposes how match audio follows the current listener, accepted ticks,
visible scene and replay clock.

## Authoritative pacing

The room loop paces itself against real time rather than against the timer. Platform timer granularity
is coarser than a tick — about 15.6 ms on Windows, which rounds a bare 50 ms interval up to 62.5 ms and
silently ran the match at 16 Hz — so the loop wakes several times per tick and advances each room by the
whole ticks that elapsed real time has earned, capped per wake so a stall cannot spiral into a burst.
Every simulated tick is offered to the recorder; a catch-up batch sends only its newest snapshot. Tick spacing
therefore jitters by the wake granularity while the tick rate itself stays correct, which is what the
match clock and every tick-denominated constant depend on. Gameplay rates are expressed in ticks, so
changing `HZ` means rescaling them together; finer integration for a future physics system belongs in
substeps inside a tick rather than in a faster authoritative rate.

## Presentation smoothing

Experimental physics presentation (#440) uses recorded/projected body poses for
actors, props and linked items. The receive buffer interpolates position and
shortest-arc physical angle only across compatible adjacent ticks. Bodies match
by ID, so unrelated untethered loot spawning or disappearing does not interrupt
actor motion. Each body's lifecycle, generation and placement boundaries hold
then cut; profile, endpoint-list and tick-gap changes still hold the body group. Sleep
and velocities remain authoritative values. Props use their embedded shape
descriptors and tethers join authorized, currently visible endpoints. Replay
interpolates the same way between consecutive recorded ticks and holds the last
recorded frame through sparse gaps, with no solver or velocity extrapolation
([below](#replay-playback-timing)). P4 (#441) takes the local live character from
the core's motor prediction ([29.2](29.2-physics-state-networking.md)), rather than
overwriting it with the delayed body's pose. Replay and directed views continue
using recorded/projected bodies.

**The local eye** (`public/eye.js`, #2178) is the one position camera, own sprite, fog and cover read. The
predicted pose is always the newest truth; only what is drawn is eased.
- **Motion** is followed with a 31 ms time constant.
- **A mistaken prediction** (cause `input` or `handover`) moves nothing when it is corrected. The eye keeps the
  difference and lets it go over 100 ms. While the player walks, one of up to about 18 units (180 units/s for 100 ms) never
  draws a step back.
- **Something that happened to the player** (cause `world`: a shove, a blast) is followed as motion, so it reads as an impact.
- **A cut** goes straight to the player: a placement, a lifecycle change, over 150 units of movement or hidden
  error, or a frame over `PREDICTION_LIMITS.eyeSnapMs` (200 ms, `public/physics-prediction-limits.js`).
- **A wall** known to lie across the eye's next step, or between there and the player, ends the hiding first. If it still
  blocks the way, the eye cuts.

A missed or late frame is not a cut.

Presentation smoothing is separate from simulation rate and belongs entirely to the client. Camera, own sprite, fog and cover all read one eased eye position rather than easing independently, because a fog polygon sampled at the raw predicted position while the camera eased toward it led the world by the easing lag and stepped at the input tick. Anything that only moves on an authoritative frame — projectiles, effect rings — is advanced by the elapsed fraction of a tick, since drawing it at the last received position makes 20 Hz motion visibly step at frame rate. The visibility polygon culls each segment to the angular wedge its endpoints subtend and sweeps those wedges in ray order, which is an exact optimisation, not an approximation, and is tested as such.

Everyone but the viewer is drawn from a receive buffer rather than from the newest frame. `public/snapshot-buffer.js` keeps recent authoritative frames and reads them back at a playhead held two ticks behind the newest arrival, interpolating position and heading between the two frames that bracket it. Frames do not arrive evenly — the loop wakes on a coarser granularity than a tick, a catch-up batch collapses several ticks into one payload, and the network adds its own jitter — so a renderer that eases toward the newest position turns every one of those into a velocity spike, and does it at a rate that changes with frame rate. Paying a fixed 100 ms instead buys motion as smooth as the path the simulation actually took. The viewer's own player does not pay it, because that one is predicted forward from unacknowledged input instead.

Drift between the playhead and its target is taken out by dilating time by at most ±15%, never by moving the playhead, because moving it is the discontinuity the buffer exists to remove. A gap larger than ten ticks is not drift but a different position entirely — a join, a resumed tab, a replay closing back to a live match — so it cuts, and drops the history before it rather than interpolating across it. Running past the newest frame holds the last state rather than extrapolating: inventing motion there is what produces a rubber-band when the real state arrives. Discrete state — health, status, cloak — is read from the later of the two frames, so gameplay feedback is not held back by the presentation delay; only position and facing interpolate.

Terrain, structures, gates, sensors and the hazard band are drawn everywhere and dimmed where they fall outside sight, so the arena stays readable and out of sight cover appears shadowed rather than absent. Actors, loot, shots and effects are withheld instead, and draw above the shade so anything in view reads at full brightness. Per entity visibility reuses the visibility polygon the fog is already drawn from — a log time query against its angle sorted vertices — so what is drawn and what is lit can never disagree, and no extra rays are cast.

If a player's own subject is temporarily missing, the scene likewise has no
current sight: terrain is shaded, roofs stay opaque and dynamic entities are
hidden until the subject returns. Missing a subject does not enable an omniscient
player view.

## Replay playback timing

The render playhead is continuous. A rendered frame is somewhere inside an
authoritative tick, not on one, so the playhead retains its fraction at every
playback speed and only frame lookup floors to a tick. Rounding the stored playhead
loses elapsed time, and rejecting a fractional query freezes displayed playback.
Presentation alpha is zero wherever the shown frame is not the playhead's own tick —
leading gaps, omitted intervals and incomplete tails — and on a tick whose next one
was omitted, so shots hold with the players, because interpolating there
would invent motion the recording never contained. See
[26](26-recording-contract.md).

Between two consecutive recorded ticks a replay interpolates motion exactly as the
live view does, through the same `public/frame-interpolation.js`: position, facing and
physics bodies, with the same cuts at a placement or a body's end. It differs in two
ways, because a recording already holds the next tick. There is no presentation
delay, and discrete state (health, status, who is present) comes from the earlier
tick, so nothing shows before the tick on the replay's clock. The HUD reads the
recorded state itself.

The playhead advances against the **wall clock**, anchored at the last jump, not by
accumulating the per-frame delta. Phaser smooths and clamps the delta it reports, so
accumulating it runs a replay slow in exact proportion to how long the client's
frames are; the observed effect is recorded in
[42.2](42.2-runtime-performance.md#replay-wall-clock-observation). Anchoring also keeps rounding from accumulating across the
thousands of frames a ten-minute match lasts. Every jump — opening a replay,
seeking, resuming, changing speed — must re-anchor, or the elapsed time since the
last anchor is re-scaled by the new rate and the playhead leaps.

Coverage for this must assert an invariant that holds for whatever frames the
browser happens to render. A headless frame is longer than a playback tick at every
supported speed, so a test that assumes a rendered frame lands inside a chosen tick
fails against working code. Elapsed time, by contrast, *is* assertable now that
playback follows it, and must be timed inside the page: driving the clock from the
test counts the driver's own round trips as playback time.

## Replay camera

A directed view — a replay, or a spectator with no player of their own — frames the
whole arena. Live chain maps are 17,280 by 8,640 units, the diamond zone plan at its
default size ([55](55-zone-plans.md)); legacy maps are 24,000 by 12,000. Both are far wider than a
player's view, so at that zoom an unscaled contestant covers only a few pixels and
the roster is unreadable. Markers are therefore enlarged by the ratio the camera is
zoomed out by, which holds their apparent size steady rather than letting it shrink
with the camera, and never reduces them below life size. Names hold a fixed pixel
height instead of riding that scale, and are authored above their drawn size so the
glyphs are always downscaled. A directed view has no fog to separate the roster by,
so role reads from a ring around each marker instead.

A replay can also be given a subject, chosen from the recorded roster or by clicking
a marker. The camera then follows that player at the zoom they played at, markers
return to life size, and off screen geometry is culled the way it is in a live view.
The subject comes from the recording's roster rather than the displayed frame, so a
player can be chosen before they appear and stays selectable after elimination.
When the current frame does not contain them, the camera holds their latest known
authoritative position at or before the playhead. Before any such position exists,
it frames the whole arena. The selected ID stays selected in either case. An absent
subject supplies no sight in player-vision mode; omniscient mode remains omniscient
([24](24-networking-privacy.md)). Reappearance resumes follow and current sight.

Replay history is queried by subject and destination time, independently of the
order in which the viewer visited frames. Seeking backward, seeking directly into
an absence, or changing subjects cannot reuse a later position or another subject's
camera history. Even the first retained frame displayed during a leading recording
gap (26) cannot supply future follow position or sight. A retained frame held through
an omitted interval keeps its recorded subject and sight; an omitted interval is
not evidence that the subject disappeared. Seeks and subject changes clear the
eased eye and gate observation memory, so neither carries knowledge backward.
Live directed follow retains positions from its buffered presentation frames,
rather than jumping ahead to a newer network frame when a subject disappears; a new
map or connection starts fresh. Camera history never becomes a synthetic player
or a source of reveal privileges.

Changing subject cuts rather than pans, because gliding across the arena would lose
the subject for seconds. Following shows that player's own sight by default, as the
dev view does: the camera director (22.4) owns follow for every directed view, and V
turns the fog off to show the whole recording around them (24).

## Level of detail and camera culling

When zoomed out framing the entire arena or navigating via the camera director,
rendering hundreds of static fixtures, items, sensors, and traps at full fidelity
imposes severe CPU tessellation and draw overhead on Phaser Graphics. A level of detail
(LOD) mechanism scales dynamic and fixture detail to camera zoom:

- **View culling:** `nearView` bounds tests are measured from the actual camera viewport
  center (`cx, cy`), ensuring that off-screen geometry is culled even when `eye` is null
  (such as in unfogged directed, spectator, or free-camera views). Spider traps cull their
  home web ring (`nearView(trap.homeX, trap.homeY, 240)`) and roaming body
  (`nearView(trap.x, trap.y, 30)`) independently up to their 360 leash radius.
- **LOD thresholds:** Owned by `shared/view.ts` as named constants (`LOD_LOW_ZOOM = 0.2`,
  `LOD_LABEL_ZOOM = 0.35`, `LOD_MEDIUM_ZOOM = 0.5`).
- **Map labels:** Static building, transit, charger, entry, and exit labels are hidden
  below `zoom < LOD_LABEL_ZOOM` (0.35), where sub-pixel text becomes illegible smudge,
  eliminating dozens of redundant text draw passes.
- **Low LOD (`zoom < LOD_LOW_ZOOM` / 0.2):** Gates and doors collapse from nested rounded rects,
  strokes, and inner glyphs into bounding rectangles: open gates and doors draw as stroked
  outlines while closed ones draw as solid fills, preserving passage affordance at low zoom.
  Sensors omit sub-pixel center dots while retaining range circles and sweeps; spider traps omit
  spoke line segments and leg strokes. Loose pickups use nested squares with tier outside
  kind for weapons and kind outside badge fill for other items.
- **Medium LOD (`LOD_LOW_ZOOM <= zoom < LOD_MEDIUM_ZOOM` / 0.2 to 0.5):** Loose pickups
  show the authored icon over its badge at reduced texture resolution.
- **High LOD (`zoom >= LOD_MEDIUM_ZOOM` / 0.5):** The [pickup drawer](../public/frame-drawing.js)
  adds charge, count and tier marks where applicable. Pickups follow their bodies. By default
  they cast no shadow. The solid badge separates each icon from the ground ([29.4.1](29.4.1-svg-asset-strategy.md#svg-art)).
