# Mine fuse

How a lit mine warns a runner ([14](../../14-match-rules.md#mine-fuse), look in [11.2.6](../../11.2.6-effects.md)).
From this revision, after `npm ci`:

```sh
npm run core:build
node tools/mine-fuse-capture.mjs
```

It writes `test-results/issue-2228/mine-fuse.png`, five 380 × 340 panels at 1.12× and DPR 1 in the signature palette, on bare ground
with no fog. A simulated match on `content-mine-fuse-1` supplies the states: one runner crosses the middle of a mine at full speed, without a boost.
The panels show the resting mine, then the tick that lights it, then 7, 14 and 20 ticks later. The fuse is 21 ticks. The live scene draws each state.

The panels are stills at fixed states. They don't show the extra delay a player sees from the network, how the ring reads against busy ground,
or how it looks to someone with reduced color vision. The image is attached on Forgejo ([33](../../33-maintenance.md#figures-and-reports)).
