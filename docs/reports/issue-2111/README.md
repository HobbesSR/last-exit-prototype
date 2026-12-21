# Region Workshop benchmark admission (#2111)

On 2026-12-21 UTC, clean `1e45062722600c4a3bfb373acc07498af69f2ed8`, Windows x64,
Ryzen 9 5900X (24 logical CPUs), Node 24.15.0, dependencies from the pinned lockfile.
The production run used headless Chrome 158.0.8127.108 at 1280 × 792.
After building the core, run these in order, each in a fresh session, with the
[exclusive machine lock](../../31.2-benchmarks-and-timing-tools.md#tools).

```powershell
node tools/region-workshop.mjs bench --samples=1 --session=issue-2111-direct-1e450627
npm.cmd run brief -- workshop bench --samples=6 --session=issue-2111-brief-1e450627
node tools/region-workshop.mjs bench --samples=1 --production --session=issue-2111-production-1e450627
```

Each run used `--out=test-results/region-workshop/<session>/bench.json`.
The PR carries the JSON as `direct.json`, `brief.json` and `production.json`.
All runs used the junkyard presets at this revision. Each started with a cold typical
build at seed 4217, then used consecutive seeds from 4217 for each warm series,
and built all six gallery presets at 4217 with schematic rendering. Production added
a cold render at 4217 and warm renders at 4218–4220.

| Launch | Typical builds | Large irregular | Schematic / diagnostic | Wall ms | Process CPU ms | Other CPU busy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Direct | 1 | 1 | 1 / 1 | 4,920 | 7,219 | 6.96% |
| Brief | 6 | 5 | 6 / 6 | 11,976 | 15,047 | 7.95% |
| Direct with production | 1 | 1 | 1 / 1 | 9,301 | 9,141 | 10.81% |

Each row is one run. The lock sampler covers the measured workload and excludes time
waiting for the lock. Process CPU includes worker threads. Chrome runs separately.
The workloads differ and the sample sizes only exercise admission, caps and reporting.
