# Create content for Last Exit

[Host a playtest](README.md#host-and-play) · [Regions](#build-a-region) · [Gladiator kits](#design-a-gladiator-kit) · [Loot](#design-loot) · [Lab catalog](#browser-labs-catalog) · [Command line](#command-line-and-mcp-tools)

A runner needs three seconds at a charger. Where could they take cover? What could a gladiator do to flush them out? What would make a runner risk a detour for supplies?

You can try a layout in the browser and save it as a design. To make it appear in generated matches, work on the region builder. Kits and loot use match content and simulation code. You can [playtest your work locally](README.md#start-a-game) while [outside contributions are closed](README.md#contributing-and-direction).

## Build a region

### Give the runner cover

After [setup](README.md#host-and-play), run `npm run dev`. Open `/dev/micro` on the printed server address. This exercise uses a desktop browser.

1. Choose **Charging** under **Region type**. Use **Rectangle**, **24 × 18** cells, seed **4217** and loot tier **2**. Choose **Edit in Region Editor**.
2. Press `M` for **Walk mode**. Shift-click clear ground just inside the west entrance. Walk toward the charger with `WASD` or the arrow keys. Press `Esc` to edit again.
3. In **Fill** mode, press `S` for **Placeable**. Choose **cover piece**, set **piece** to **crate**, and click an empty cell just above the route, a few cells west of the charger.
4. Press `M` again. Try the approach as both **Contestant** and **Hunter** using **Walk as**. Can each reach the charger? Check **Region checks** for a blocked path between entrances.
5. Leave Walk mode and choose **Save JSON**. Use **Import JSON** to reopen the file. The crate should still be in place.

![Region Editor in Fill mode. The selected crate is outlined in yellow above the orange path, just west of the charger. The cover piece settings are on the right.](media/region-cover.png)

*Try moving the crate one cell closer to the path. Walk both approaches again before deciding which layout to keep.*

**Can’t find an object?** Open **Browse all…** and pick **All sizes**. If its first example fails to build, the picker shows **Footprint unavailable**. You can still select it and edit the parameters. [Region Editor manual](docs/20.5.1-region-editor-manual.md)

### Make the layout repeatable

The editor saves a reference design. A builder needs to handle many footprints, entrances and seeds. Open the [charging builder](map/micro/strategies/charging.ts) and look for how it reserves standing room around the charger. Express your idea as a rule, such as keeping cover near the approach while leaving the standing area clear.

- **Change a region.** Macro generation supplies a *brief* with the cells, entrances and required sites. A micro builder fills that space and keeps the promised routes open. Region-specific choices live with the builder. Use [the builder SDK](map/micro/sdk.ts) for reusable operations, grouped by scope under `map/micro/sdk/`. [Region types](docs/54-region-types.md) · [Builder structure and art](docs/20.9-builder-structure.md) · [SDK guide](docs/20.3-builders-decomposition.md#the-builder-sdk)
- **Add an interactive object.** Inspect examples at `/dev/micro/placeables`. Define the object’s footprint, geometry and placement rules. If it moves or reacts to contact, try the relevant interaction in `/dev/physics` and check the live tick too. [Adding a placeable](docs/20.8-placeables.md#adding-one) · [Physics](docs/29.1-physics-design.md) · [Buildings](docs/56-buildings.md)
- **Change which regions meet.** Open **Chain Library** in `/dev/map`. Follow the tiles and set pieces into [the bundled library](map/macro/content/). [Macro quick start](map/macro/README.md#run) · [Tile library](docs/52-map-primitives-and-library.md) · [Perimeters](docs/52.1-perimeter-authoring.md) · [Zones](docs/55-zone-plans.md)

## Design a gladiator kit

Start with a move and a response. This example uses the Striker, a kit from an older content set with less to trace. It can close the gap with **Overdrive**. Can a runner see the burst early enough to duck behind the crate?

1. **Try the existing move.** Run `npm run dev -- --content=content-23`, open the printed URL and choose **Gladiator → Striker**, then use `Q` while running. [Watch the replay](README.controls.md#replays) from a nearby contestant’s perspective. [Roles and counterplay](docs/12-player-requirements.md#information-and-counterplay)
2. **Trace the tuning.** Follow `kits.striker.cooldown` from the [base content](shared/config/content/content-6.json) through [match setup](shared/simulation/tick-match.ts) to [Overdrive in Rust](rust/core/src/tick/movement.rs). The cooldown controls when the next burst is available. [`OVERDRIVE_TICKS`](shared/simulation/rules.ts) controls how long this burst lasts.
3. **Design the response.** For a new ability, give opponents a visible cue and time to react. Connect the ability to a [simulation ID](shared/enum-tables.ts), implement the action in the tick and decide when bots should use it. Check selection in the lobby, activation and cooldown in play, and the result in a replay. The default’s kits also have an ultimate and station cards. [Current kits](docs/14.2-gladiator-overhaul.md) [Types](docs/23-types.md) · [Bot decisions](docs/27.3-tick-adapters.md#core-bot-intent-4e) · [Kit presentation](docs/22.7-content-and-presentation.md#presentation-descriptor)

## Design loot

### Change where supplies appear

On your [development server](README.md#start-a-game), open `/dev/map` and choose **World**. Enter seed `experiment-1`, choose **Generate** and switch on the **Loot** layer. Find a hut. Would you risk going inside for the supplies? Check the route through the doorway and compare it across several seeds.

The [hut builder](map/micro/strategies/hut.ts) chooses **where** to place loot sites and requests the `starter` table. The [loot resolver](shared/simulation/loot-tables.ts) chooses **what** to put there using the site, seed and match catalogue. Look at `starterWeights`. Only tier 1 has a positive weight. Compare that with `general`, whose weights vary across the map. [Loot tables](docs/14.1-equipment-and-loot.md#loot-tables-1466) · [Containers](docs/14.1-equipment-and-loot.md#containers-1468)

### Introduce an item

Start with the [item catalogue](shared/simulation/item-catalogue.ts). Decide what can carry the item, how it stacks, what activates it, and what survives a drop. Check the full-inventory case. Ground pickups and inventory icons share [live art bindings](public/art-catalog.js). Check both views for the same item and tier. [Equipment rules](docs/14.1-equipment-and-loot.md) · [Pickup art](docs/29.4.1-svg-asset-strategy.md#svg-art)

## Try new tuning

Would you still need that crate if charging took two seconds? In a local fork, try a [match content set](shared/config/content/) that changes one number.

1. Create `shared/config/content/content-quick-1.json` with the following contents.

   ```json
   {
     "id": "content-quick-1",
     "extends": "content-22",
     "channelTicks": 40
   }
   ```

2. In the [content loader](shared/config/content.ts), follow the example of `set22`. Import the new file as `setQuick1` and add `'content-quick-1': setQuick1,` to `CONTENT_FILES`.
3. Add `LAST_EXIT_CONTENT=content-quick-1` to `.env.local` beside `package.json`. Restart `npm run dev`, start a fresh match and time a charge. At 20 ticks per second it now takes two seconds. Try an exit and a medkit too. [All three share the timer](README.forking.md#change-a-rule).
4. Remove that line and restart the server to compare with the [default set](shared/simulation/content.ts).

The same approach works for kit and loot tuning. A set inherits from its parent via `extends` and replaces **whole top-level fields**. Overriding `kits` means supplying the complete kit table. [Content ownership](docs/22.7-content-and-presentation.md#owners-and-dependency-direction) · [Match content and recordings](docs/31.3-content-batches-and-recaptures.md#the-frozen-fixture)

## Browser labs catalog

Open `/dev` and pick a tool group on the right. Click **Overview** to return to the groups or **Last Exit** to open the full site map. All paths below use your running development server.

| Lab | What to try |
| --- | --- |
| [Map Lab](docs/53.1.1-map-lab.md) · `/dev/map` | In **World**, measure a route from spawn to exit and inspect a region. In **Placement**, step through tile choices. In **Chain Library**, edit tiles and set pieces. |
| [Region Builder Explorer](docs/20.5-tools-and-next-boundaries.md#inspect-and-verify) · `/dev/micro` | Generate a region from an example shape or a Map Lab brief. Inspect buildings, roofs and paths through entrances. |
| [Region Editor](docs/20.5.1-region-editor-manual.md) · `/dev/micro/editor` | Edit the footprint in **Brief**, then compare alternative layouts in **Fill**. |
| [Placeables](docs/20.8-placeables.md) · `/dev/micro/placeables` | Change an object’s parameters and inspect its footprint or the reason placement failed. |
| [Decomposition Inspector](docs/20.4-hierarchical-generation.md#bounded-hierarchical-exploration) · `/dev/micro/decomposition` | Compare **Flat** and **Tree** partitions. Invalid refinements identify the leaf and plan. If the work budget runs out, look for the last fully evaluated alternatives. |
| [Generation Trace](docs/20.5-tools-and-next-boundaries.md) · `/dev/micro/generation` | Step through a `block` region from partitioning to a layout you can walk. |
| [Physics Playtest](docs/27.3-tick-adapters.md#physics-lab-1391) · `/dev/physics` | Try doorway squeezes, rotated crates and hook tethers. Export and rerun a [diagnostic recording](docs/26-recording-contract.md#physics-lab-diagnostic-recordings). |

## Command-line and MCP tools

### Rebuild the charging example

Run from the repository root in PowerShell. This builds a fresh region and checks its entrances. The editor’s saved design is a separate file.

```powershell
New-Item -ItemType Directory -Force -Path test-results | Out-Null
node tools/micro-region.mjs --type=charging --shape=rectangle --width=24 --height=18 --seed=4217 --out=test-results/charging-4217.json
node tools/micro-region.mjs --validate=test-results/charging-4217.json
```

### Compare layouts

Run `node tools/region-workshop.mjs --help` for commands to discover cases, pin a baseline and compare builds. The CLI validates flags before opening a session. The MCP tools reload their warm worker when watched sources change. Start the stdio MCP server with `node tools/mcp.mts`. [Region Workshop](docs/53.1-map-lab-and-tools.md#region-workshop) · [Tool architecture](docs/22.8-development-tools.md)

### Inspect a whole map

Use the same `test-results` directory as above. The first command generates a map. The next two inspect that saved result.

```sh
node map/tools/cli.mts generate --seed experiment-1 --out test-results/map.json
node map/tools/cli.mts validate test-results/map.json --diagnose true
node map/tools/cli.mts navigation test-results/map.json --out test-results/nav-report.json
```

For a seed batch, use `node map/tools/cli.mts batch --seed experiment --count 20`. For a partition example, use `node tools/decompose-region.mjs --shape=neck --out=test-results/decomposition.json`. Run `npm run fill` to inspect builder fill. [Map tools](docs/53.1-map-lab-and-tools.md) · [Historical audit checkouts](docs/42-performance-history.md#runnable-tools-and-historical-witnesses)

### Verify a builder change

Before editing a builder, capture briefs from a checkout matching the baseline. This runs a full sweep. Then replay just the relevant region type while iterating.

```sh
node map/tools/cli.mts sweep --capture-briefs map/tools/fixtures/chain-baseline.json
# After editing the charging builder
node map/tools/cli.mts sweep --check map/tools/fixtures/chain-baseline.json --type charging
```

For the full sweep, omit `--type charging`. Use the [changed-area checks](docs/31-verification.md#choosing-checks-by-changed-area) to decide when it’s required. Changes to default generated maps follow the [map content batch policy](docs/31.3-content-batches-and-recaptures.md#content-changes-one-bump-per-batch). [Brief replay](docs/53.2-the-sweep.md#replaying-one-region-type) · [Build a fork](README.forking.md) · [Contribution policy](README.md#contributing-and-direction)
