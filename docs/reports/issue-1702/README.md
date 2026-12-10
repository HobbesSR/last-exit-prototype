# Issue #1702 — Art slice 6: roofs, canopies, wear/scar marks and decals

Ref: #1702 (parent #1695), branch `antigravity/1702-roofs-canopies-wear` (`0a5e94ea`, captures vs `forgejo/main` `344910d3`).

## Changes summary

- **Roofs (`roof`, `roof.vent`, `sign.*`):** Declared roofs (`map.roofs`) and fallback building roofs now draw through the shared polygon drawer (`roof.svg` + `pattern` ridge stripes with repeat `24` and inset `4`), reading `roofCellBorders` so only exposed edges receive rim and eave strips while interior joints and recesses remain flush. Roof vents use `roof-vent.svg` (`roof.vent` Point asset) with cell-coverage checking over recessed roofs, and `roofSign` draws `roof-sign.svg` (`sign.board`, `sign.backing`, `sign.stripe`). Roofs cast no ground shadows and preserve group fade alphas across `restyle()`.
- **Canopies (`canopy`):** Tree crowns moved onto `tree-canopy.svg` rendered onto the overhead `'canopy'` group via `recordPoint`, casting no ground shadow (only tree trunks cast ground shadows).
- **Wear, scars, floor stains, and decals (`mark.*`, `decal.*`):** All cosmetic building and ground wear/scar marks (`impact-crater`, `patch-repair`, `pavement-crack`, `vegetation-patch`, `drain-stain`, `faded-panel`, `scorch-group`, and `floor-stain`) moved from procedural `ops` in `public/appearance.js` onto 8 authored mark SVGs rendered deterministically via `appearanceHash` / `appearanceUnit`. Setting `wear: false` removes all cosmetic wear and scar marks on both buildings and ground. Door and window decals (`map.decals`) moved from `drawDecal` onto `decal-window.svg` and theme-keyed `decal-door-{hut,depot,compound,plain}.svg` rotated by `side`.
- **Fixture & doc updates:** Updated `public/assets/art/params.json`, Inkscape 1.4.2 roundtrip exports (`tests/fixtures/art/inkscape/`), `docs/29.4-drawing.md`, and `docs/29.4.1-svg-asset-strategy.md`.

## Paired captures (`--roof-review`)

Generated with:

```powershell
node tools/shadow-capture.mjs --ref forgejo/main --roof-review --out docs/reports/issue-1702
```

Artifacts:
- [sheet-signature.png](sheet-signature.png)
- [sheet-prototype.png](sheet-prototype.png)
- [index.html](index.html)
- [meta.json](meta.json)

Verified views in both `signature` and `prototype` palettes:
- `roof-covered` — covered `depot-roof` (south recess with exposed borders, vents, `roofSign`, roof wear/scars, 4-side door/window decals) and fallback `shop` roof (`alpha: 1`).
- `roof-midfade` — `depot-roof` eased smoothly mid-fade (`signature` `0.573`, `prototype` `0.573`) while neighboring `shop` roof stayed opaque (`1`).
- `roof-midfade-restyle` — palette switched mid-fade (`signature` -> `prototype` at `0.573`, `prototype` -> `signature` at `0.573`) with `sys.sceneUpdate` paused; new palette tiles rendered with zero alpha drift across `setArtOptions` and screenshot capture.
- `roof-revealed` — roofs faded to `0`, exposing building interiors and authored `floor-stain` marks.
- `roof-wear-off` — `wear: false` hides building roof marks (`fadedPanel`, `roofDrainStain`, `scorchMark`, `impactCrater`, `vegetationEdge`) while retaining structural vents, `roofSign`, rims, eaves, ridges, and `decals`.
- `wear-on` vs `wear-off` — all 7 sidewalk/ground wear & scar marks appear under `wear: true` and vanish under `wear: false`, while `tree-dark` / `tree-bright` canopies remain overhead with no ground shadow.

## Tile-build benchmark (`bench:client --tile-build`)

Measured sequentially with `npm run brief '--' bench:client --seed=4217 --seconds=12 --tile-build --json` (neither run contended: `otherBusyShare <= 0.181`):

| Metric | `forgejo/main` (`cdcef2f3`) | `antigravity/1702` (`36c0e9b4`) | Delta |
| --- | ---: | ---: | ---: |
| Tiles built | 41 | 41 | 0 |
| Tile build total (ms) | 200.4 | 143.7 | -28.3% |
| Tile build mean (ms) | 4.888 | 3.505 | -28.3% |
| Tile build p95 (ms) | 10.700 | 6.700 | -37.4% |
| `render.frame` mean (ms) | 2.271 | 2.264 | -0.3% |
| `render.roofs` mean (ms) | 0.127 | 0.128 | +0.8% |
| `render.tiles` mean (ms) | 0.045 | 0.043 | -4.4% |
