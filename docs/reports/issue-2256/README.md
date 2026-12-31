# Alive count and hunter roster (#2256)

[Information rules](../../15-information-rules.md#gladiator-stations-and-casts-2223)
and [wire 38](../../24-networking-privacy.md#hunter-status-and-spider-silk-wire-38-2256-and-2258)
give the exact deadline to the hunter side. A contestant sees a hunter's
kit, callsign and Down state. The room can send that state for a hunter
whose position is still hidden.

To reproduce, use the revision linked in the issue and run in PowerShell
from the repository root with Chrome installed.

```powershell
$env:GLADIATOR_HUD_CAPTURE = '1'
npm.cmd run brief -- test:browser client:gladiator-hud
npm.cmd run brief -- test:browser rooms:browser
```

- In `test-results/issue-2253/`, compare `contestant-down.png` and
  `respawn.png`. Two browsers watch the same Pyromaniac go down. At
  05:39 both show 14 contestants alive. The contestant's phone reads
  Down and the hunter's desktop reads Down 10s. The browser check
  verifies the text in both live sessions.
- `arena-hud.png` shows the hunter before the encounter at 1,440 × 900.
  `test-results/mobile.png` shows a contestant at the entrance in a
  separate 390 × 844 touch session on the same seed 9 arena.
- `contestant-hud.png` and `hunter-hud.png` use a controlled 11-contestant
  scene with Ice hunter down. The first renders just the HUD at phone
  size. The second isolates the roster at desktop size. Both render the
  same instant. The first says Down and the second says Down 6s. This
  pair exercises the HUD guard even when given a deadline. The [room
  test](../../../tests/gladiator-station.test.js) checks its omission
  from contestant and directed frames.

At play size, can you pick out the count, tell the kits apart and see
which hunter is down without losing sight of the arena on a phone?
