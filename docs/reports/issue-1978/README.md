# Searchable sedan rear (#1978)

Run `npm run brief -- test:set client:containers --browser`. The browser
witness places a west-facing sedan beside a gun case. The player starts
three units closer to the trunk. Pressing E opens it and transfers the
hint to the case.

Compare `test-results/trunk-closed.png` and `test-results/trunk-open.png`
at 1280 by 800. Is the open hatch legible beside the player? Can the player
tell which container E will open next? The relevant sheets are 11.2.1
(loose props) and 11.2.4 (state marks).
