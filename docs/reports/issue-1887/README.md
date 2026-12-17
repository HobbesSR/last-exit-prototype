# Effect overlap and zoom (#1887, #1874, #1855)

Run `node tools/effect-overlap-capture.mjs` at the revision containing
this report (production base 0f746660). The tool writes native PNGs and
playback.json under test-results/issue-1887. Chromium draws the Signature
scene at 840 by 420, DPR 1, through the arena WebGL renderer. Each sheet
reads left to right, top to bottom. The crops preserve source pixels.

## What changes together

The scene uses authored snapshots at 20 Hz with zero fractional tick.
Positions, field switches and the successful stun are inputs. This checks
presentation against those inputs. Simulation admission, cover damage
and delivery jitter need a match replay. See [11.2.6](../../11.2.6-effects.md#family-06--effects)
and [29.4.1](../../29.4.1-svg-asset-strategy.md).

- **overlap.png** shows ticks -4, 0, 5 and 12 at 1.12x. The six-tick
  fuse gives way to the broken blast at the barrel center. The red
  contact ring expands and the tracer crosses the field. The second
  warning enters at tick 3. The brighter curved active edge remains
  traceable through it. Both fields stop at 10 in this fixture. The
  burst, contact and pulse have expired by 12. No persistent scorch
  appears. The field crosses cover and depicts maximum open reach.
- **owner.png** follows the affected player at 0, 3, 30 and 31. Cover
  excludes both distant contacts from the sight sample. The violet
  pulse stays on the ground while paired tabs move with the actor.
  The actor ring buffer holds 14 entries at contact, 50 through the
  last stunned frame and 14 on release. The tool checks these relative
  transitions and the admitted centers. The separate unlit.png view
  uses director sight at tick 3 with lighting disabled.
- **reduction.png** holds tick 3 at 0.51, 0.50, 0.49, 0.35, 0.21, 0.20,
  0.19 and 0.16x. The final 0.20x control spreads actor origins fivefold
  around the same center. The 12-unit wall loses its face below 0.50.
  The outer flame tip and burst are visible in the control. In the
  tight group the enlarged costumes and bars conceal most of both by
  0.21. The previous role-ring change protects costume interiors but
  cannot expose the ground underneath. Use follow for this crossing.
  Any change to the directed marker floor needs a separate visual call.

## Work at overlap

In the recorded run all three passes sampled each of 38 ticks, -6
through 31. Wall-clock playback can skip ticks on slower machines.
Check `missingTicks` by zoom in playback.json before comparing peaks.
Peak foreground command-buffer lengths were 449 at 1.12 and 0.50,
390 at 0.20, falling to 45, 45 and 0 respectively after release.
The peak includes two fields, three contacts, one projectile and the
pickup cue. These are Phaser buffer entries, including operands.
They measure neither GPU time nor draw submissions.

With the overlap held still, the camera steps from 1.29 to 0.16 and
back by 0.01 per rendered frame. Corresponding foreground lengths
matched in both directions. Scene texture keys grew from 39 to 118
on the outward pass and stayed at 118 on return. This includes world
tiles. Texture bytes, other pixel densities, continuous pan across tile
boundaries and independent reader identification remain open under
#1855 and #1889. The prop-only submission control is in
[the motion report](../issue-1880/README.md).
