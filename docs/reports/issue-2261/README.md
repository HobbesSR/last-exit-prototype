# Station, turret, sight memory and Ice Hunter captures (#2261)

Use the revision linked with the captures in the issue's visual review
comment. The original capture revision is the commit that added this file
(`git log -1 --format=%H --diff-filter=A -- docs/reports/issue-2261/README.md`).
From the repository root, with the project dependencies, Chrome,
Rust WASM target and FFmpeg installed, run these commands in PowerShell.

```powershell
npm run core:build
node tools/arena-feedback-capture.mjs
$env:ARENA_FEEDBACK_CAPTURE = '1'
npm run brief -- test:set browser client:gladiator-hud physics:stun-pulse
Remove-Item Env:ARENA_FEEDBACK_CAPTURE
Set-Location test-results/issue-2261
ffmpeg -v error -y -framerate 20 -start_number 1 -i tick-%d.png -filter_complex "crop=480:272:160:72,split[a][b];[a]palettegen[pal];[b][pal]paletteuse=dither=bayer:bayer_scale=4" -loop 0 station-and-turret.gif
ffmpeg -v error -y -i memory-seen.png -i memory-hidden.png -filter_complex "[0:v]crop=480:320:160:64[left];[1:v]crop=480:320:160:64[right];[left][right]hstack" -frames:v 1 memory.png
```

The [capture tool](../../../tools/arena-feedback-capture.mjs) stages a 28 × 12
arena (seed 17, 100-unit cells) in the match core. It uses `content-27` with
a fixed 20-tick transit for the shot. The runner moves in and out of sight
by scenario placement. The browser draws the resulting snapshots with the
game scene at 800 × 520 and 1.12 zoom. The crops preserve that scale.

- **station-and-turret.gif** covers ticks 1–110 at 20 Hz. The Brawler
  departs on tick 10 and arrives on tick 30. The destination goes dark on
  tick 70. The turret rises from tick 10 to 20. The runner leaves on tick
  22, returns on tick 47 halfway through retraction, then leaves on tick
  53. The turret closes on tick 83. The full-frame `directed.png` and
  `inside.png` show tick 33 at 0.5 and 1.288 zoom.
- **memory.png** puts the contestant's last view of an opened trunk and
  raised turret (tick 126) beside the same street out of sight (tick 158).
  The tool verifies that the actual turret has closed, then removes both
  records from the hidden frame. The dim view should keep the open tab
  and the last barrel pose. The loose ammunition leaves sight.
- **tank-WIDTH.png** shows the production action panel with a staged 25%
  tank, enough for a spray and below the spike cost. The HUD test checks
  the meter at 900 × 700, 390 × 844, 568 × 320 and 360 × 640 in a
  touch-capable browser.
- **slot.png** shows the contestant's equipment strip with a stun pulse
  equipped. The test checks that the Shift label clears the tool icon.

[14](../../14-match-rules.md) owns the timers, [14.2](../../14.2-gladiator-overhaul.md)
the abilities, [15](../../15-information-rules.md) the sight rules and
[29.4](../../29.4-drawing.md) the drawing path.
