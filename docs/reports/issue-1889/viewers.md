# Replay with changing viewer knowledge

The three 380 x 340 native crops in viewer.png share the held camera at
(1000, 1000). Read left to right.

1. At tick 0 the followed contestant sees a cell on the left, a mine
   on the right and an expanding effect below.
2. Seek back from the later appearance to tick 5, when the subject is
   missing. With fog on, only the striped floor remains. No actor,
   sight polygon or minimap dot survives the seek.
3. Toggle fog off at tick 5. All three world marks return. The missing
   subject stays absent.

## Repeat the capture

Use a disposable copy of 854a2614. In the routed replay fixture in
`tests/browser.mjs`, immediately after `const state = fixtureState(tick)`
inside `absentFrame`, add these authored marks to every frame.

```js
state.items.push({ id: 'trial-cell', kind: 'cell', x: 930, y: 1000, charge: 1, capacity: 3 });
state.traps.push({ id: 'trial-mine', kind: 'mine', x: 1070, y: 1000 });
state.effects.push({ id: 677, kind: 'explosion', x: 1000, y: 1080, life: 10, radius: 48 });
```

Take a Playwright page screenshot under `test-results/issue-1889/`
after each of the existing checks named `first appearance`,
`backward seek into absence` and `fog off keeps the held follow camera`.
Use browser canvas to copy the centre 380 x 340 pixels of each frame
side by side without scaling. Run
`npm.cmd run brief -- test:set rooms:browser --browser`.
The augmented browser flow passed in 142 s. The earlier full browser
run was interrupted. The client set also passed all 296 tests,
including effect redraw after seeking and hidden-source omission.

This exercises the replay UI, focus, seek and fog on routed frames.
The repeated marks deliberately hold their state across the gap.
The playback study in [#1887](../issue-1887/README.md) covers expiry.
