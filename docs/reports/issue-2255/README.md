# Choosing a gladiator (#2250 and #2255)

Run `node tools/lobby-capture.mjs` from the repository root at the revision
linked in the issue, with Chrome installed. The tool opens a match on the
stored seed 9 arena, opens Lobbies, chooses Gladiator and a kit, joins
through Auto, then selects another kit in the waiting room. The room ID and
countdown vary. Both sizes use the default artwork at pixel ratio 1.

| Capture in `test-results/issue-2255/` | Viewport and input | Selected kit |
| --- | --- | --- |
| `deploy-desktop.png` | 1440 × 1000, Enter | Brawler |
| `lobby-desktop.png` | 1440 × 1000, Enter | Ice hunter |
| `deploy-mobile.png` | 390 × 844, touch | Ice hunter |
| `lobby-mobile.png` | 390 × 844, touch | Hook |

The [lobby](../../22.5-lobbies-and-matchmaking.md#lobby-browser) uses the
room's kit names and portraits. Auto states its first choice and the
fallback alongside the button. The waiting yard uses the ordinary pre-match
view, with a scrollable panel on a phone.

At play size, do the four portraits match the hunters in the arena?
Can you distinguish the selected kit from keyboard focus and find the
ability summary and role controls on the phone?
