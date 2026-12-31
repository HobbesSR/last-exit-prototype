# Spotted contestant on the minimap (#2257)

Use the revision linked from the issue. From the repository root with
Chrome installed, run in PowerShell:

```powershell
$env:GLADIATOR_HUD_CAPTURE = '1'
npm.cmd run brief -- test:browser client:gladiator-hud
```

The files under `test-results/issue-2253/` isolate the minimap panel
from a 1,440 × 900 view with the default palette. The controlled HUD
scene uses the seed 9 arena. Compare the revealed runner on the right
with the round gunfire ping to its left, the small hunter dot between
them and the hazard advancing from the west.

- `hunter-hud.png` and `hunter-pulse.png` are six ticks apart. Each
  square takes 1.2 seconds of match time to expand and fade. The browser
  probes the canvas twice at tick 120, then at tick 126.
- `hunter-deuteranopia.png`, `hunter-protanopia.png` and
  `hunter-achromatopsia.png` use Chrome vision emulation at tick 126.
- `hunter-static.png` holds a single square with reduced motion.
  `hunter-clear.png` ends the reveal at the same tick.
- The [contestant view](../issue-2256/README.md) keeps the ordinary self
  marker. The [information rule](../../15-information-rules.md#gladiator-stations-and-casts-2223)
  applies to a hunter's view in play and playback.

Is the square easy to find against the other cues and small enough to
keep the surrounding map legible?
