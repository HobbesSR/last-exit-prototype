# Issue 1885 pickup witness

## Ground and inventory conformance

Inventory slots use the same catalogue artwork as ground pickups. The slot
provides its own backing, count, tier and charge marks. An unknown item uses
the neutral triangle in both views. The SMG has a shorter nose and a longer,
straight magazine, which separate it from the rifle at normal gameplay
scale. Pistol, SMG, shotgun and rifle retain their original Last Exit side
profiles inside the ground badge. This is the ground and inventory proposal
for #1488. Held weapon artwork remains a separate decision under that issue.

The 12 px one-ink sheet preserves the angled cell, broad level medkit, dash
arrow, pulse burst, shield and concussion ring. The exact silhouettes are
easier to distinguish at 1.12× than in the dense study. At 0.5× the production
ground renderer shows state marks. At 0.49× it drops them while retaining
badges and symbols. At 0.2× it still draws the individual images, while at
0.19× the atlas supplies simplified kind and tier markers.

Run `node tools/pickup-capture.mjs` from the repository root after installing
dependencies. It writes screenshots and timing JSON to
`test-results/issue-1885/`. Compare the arena with the two slot strips at 1.12×.
Those strips use the production slot presentation, with a witness layout
for icons and numbers. The ground scene supplies the tier and charge rows.
The normal browser gates exercise the live HUD. To repeat the dense
comparison, run the same script against baseline sources and preserve its
output before running the candidate. The new screenshots are attached to
the visual review queue.

Baseline (70e63393) and candidate matched on the 240 placements, pool sizes
and draw counts at every sampled zoom. At 0.5× there were four pickup texture
keys and 540 foreground calls per frame. At 0.49× the foreground calls dropped
to zero. At 0.19×, 240 atlas entries replaced the individual images. Whole-frame
`render.draw` median/p95 in ms was 3.4/4.8 baseline and 3.5/5.1 candidate at
0.5×, 0.4/0.5 and 0.4/0.6 at 0.49×, and 0.2/0.3 in both runs at 0.19×.
These measurements include the street and player, and the profiler includes
warmup samples. The dense workload uses pistol, rifle, cell and medkit, so
it does not measure SMG texture cost separately.

## Retained initial witness

These are the historical figures and counts from the initial pass.

- [One-ink catalog](../../figures/29.4.1-pickup-one-ink.png)
- [Normal zoom](../../figures/29.4.1-pickup-zoom-1.12.png)
- [0.51](../../figures/29.4.1-pickup-zoom-0.51.png), [0.5](../../figures/29.4.1-pickup-zoom-0.5.png), [0.49](../../figures/29.4.1-pickup-zoom-0.49.png)
- [0.21](../../figures/29.4.1-pickup-zoom-0.21.png), [0.2](../../figures/29.4.1-pickup-zoom-0.2.png), [0.19](../../figures/29.4.1-pickup-zoom-0.19.png)
- [Measurements](counts.json)

The foreground state marks persist at 0.5 and disappear below it. At 0.2 the badges remain, while below 0.2 the shared atlas marker replaces their identities. In this initial pass, the unknown inventory kind fell back to the cell glyph.

The witness records 30 warmup and 120 timed frames per zoom on this machine. The profiler includes warmup frames, and the WebGL counts cover the whole frame. At 0.5 it records 240 pooled images using four texture keys, 540 foreground shape calls per frame, six `drawArrays` calls and no `drawElements` calls. At 0.49 foreground shape calls drop to zero and the whole-frame `drawArrays` count falls to two. At 0.19 there are 240 atlas entries, no individual images and two whole-frame `drawArrays` calls. Median/p95 `render.draw` times are 3.1/3.8 ms at 0.5, 0.3/0.4 ms at 0.49, and 0.2/0.3 ms at 0.19. Frame intervals are display-paced at roughly 16.7 ms. These figures describe this witness and machine, including the street and player, and do not isolate GPU time or establish a general frame-rate guarantee.
