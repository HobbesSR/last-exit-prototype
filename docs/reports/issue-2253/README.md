# Station controls (#2253 and #2254)

Use the revision linked from the issue. Run from the repository root in
PowerShell with Chrome installed.

```powershell
$env:GLADIATOR_HUD_CAPTURE = '1'
npm.cmd run brief -- test:browser client:gladiator-hud
```

Look in `test-results/issue-2253/`. The attached images use the default
palette. The [rule](../../14.2-gladiator-overhaul.md#deaths-and-drafts)
gives current hunters one shared and one kit offer. Older hands still
need room for a third choice.

- `live-upgrades.png` is a 1,440 × 900 Pyromaniac seat in the live room
  on the seed 9 arena. A contestant death has banked a draft. The station
  shows both choices and the remaining travel cooldown. The same run
  heals an injured hunter in the panel, takes a trip, spends a draft
  and loses access to the panel on death.
- `station-phone-two-offers.png` uses the production panel with a
  controlled 390 × 844 touch viewport. Air intake pairs with Second pass
  in the build. Details opens the full card text.
- `recovering.png`, `interrupted.png` and `unavailable.png` use the
  earlier three-choice hand at 900 × 700. The first two show the halfway
  mark and a cancelled channel. The last shows a selected destination
  that became unavailable. Restoring the route makes it eligible again.
- `station-landscape.png` checks the short 568 × 320 layout. Scroll the
  panel vertically to reach the remaining sections in a short viewport.

For the two-choice trial I ran six complete bot matches on the stored
arena with its portal graph, using match seeds 4217, 9, 1, 2, 3 and 4
and the loop from the [mirror test](../../../tests/slow/tick-adapter-match.test.js).
All 18 final builds contained a pair listed in the
[card guide](../../../shared/gladiator-cards.ts). The builds used 228
picks and contained 52 pairs, counting each pair once per build. These
seats used Pyromaniac, Ice hunter and Brawler.

The browser exercises single selection, Enter, clearing a choice, a
mouse double-click, taps on the map and confirm button, and tapping an
upgrade. Health, shield and taking-damage feedback stay in the header.

Corey's visual calls are whether the cards make a combination easy to
spot, whether channel progress and interruption read during a fight,
and whether the phone layout leaves enough room to choose a station.
