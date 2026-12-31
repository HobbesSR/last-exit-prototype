# Reading a web from the street (#2258)

The [design note](/corey/astra_test/issues/2258#issuecomment-35491) precedes
implementation. The [trap rules](../../14-match-rules.md#traps) describe the
contact and pursuit states. The [effects sheet](../../11.2.6-effects.md#before-the-warning)
and [street study](../../11.2-art-bible.md#compose-a-street) set the reading
distance. The linked issue holds the pictures.

## Drawings

Run from the repository root with Chrome installed and the core built.
Use the revision linked in the issue.

```powershell
$env:TRAP_CAPTURE_OUTPUT = 'test-results/issue-2258'
node tools/trap-discovery-capture.mjs --silk
```

These are WebGL frames at 1,000 × 680 in the production scene. The runner
starts at (4630, 5794) in stored arena 9 with spider `trap-6685` and
walks north on ticks 3–17. The runner cuts the trip strand to one side
of the slowing mesh. The five stills keep the runner's sight mask.

| Frame | Tick | What to inspect |
| --- | ---: | --- |
| `silk-rest` | 1 | Two fan roots at the solid edge, two floor pins and the thin signal strand |
| `silk-contact` | 15 | The line tightens and the first body appears at the seam |
| `silk-crawl` | 20 | The spider moves down the silk during its warning |
| `silk-chase` | 29 | The spider is free to chase after tick 25 |
| `silk-grapple` | 36 | A grapple after the warning and approach |

`silk-street-1.12`, `silk-street-0.5` and `silk-street-0.2` show the
same resting site from the unobstructed director camera at play and
reduced scales. Check how quickly the fine detail drops out alongside
rubble, traffic lanes and other traps.

## Placement checks

[The paired arena run](../issue-2252/README.md) checks each mesh once
with all gates closed. The home must be inside, the trip pin outside,
and the seam within 1.51 units of a solid. Check the polygon for overlap
and sweep the perimeter and the trip segment with 0.5 unit clearance.

| Arena | Homes | 132 wide | 95 wide | 66 wide | 42 wide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 12 × 6 | 129 | 60 | 44 | 22 | 3 |
| 24 × 12 | 600 | 284 | 171 | 110 | 35 |

All 729 sites attached to a solid. The widths are rounded world units
between the floor pins. The ground stake fallback is for open scenarios.

## Visual calls

Can a careful runner follow the resting strand at play zoom and still
miss it in a hurry? Does the half-second crawl read as a warning from
the right piece of cover? At reduced zoom, can you still read the lane?
