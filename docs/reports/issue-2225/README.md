# Curved arena edge captures — #2225

Pictures of a map with a rounded arena edge, drawn by the game's own renderer. The images are attached to
[#2225](/corey/astra_test/issues/2225), and each comment there names the commit they were made at.
The rules are in [55](../../55-zone-plans.md#rounded-edge) and the measurements in [42.101](../../42.101-curved-arena-edge.md).

```
node tools/arena-edge-audit.mjs --capture --edge=enclosing --size=12x6 --seeds=7
```

It writes five pictures of 1500 × 850 and one JSON file to `test-results/arena-edge/`. The JSON gives the seed, the map's size,
its obstacle count and each view's centre and zoom.

| Picture | View | Zoom |
| --- | --- | --- |
| `map` | the whole map | fitted |
| `slope` | the north-west slope | 0.7 |
| `tip` | the western tip | 0.7 |
| `top` | the northern tip | 0.7 |
| `play` | the north-west slope at play height | 1.12 |

`slope` and `play` show the wall with its spurs, fallen slab and cover, and `slope`, `tip` and `top` a wall across the band. `play` is the height to judge the look at.

Leave `--capture` out to measure instead: the share of the curve with wall, pieces, build time, the longest run at five
depths beside the wall, the longest walk inside the band, and the way left past each spur and heap. `--detours` builds whole maps and
measures the way round each wall that crosses the band, and counts the band's cells that nobody can reach. [42.101](../../42.101-curved-arena-edge.md) holds the results.

**Conditions:** default live content, the signature palette, a director's camera with no fog and no players, and Chrome through
the project's Playwright helper.
