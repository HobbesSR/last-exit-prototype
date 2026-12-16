# Last Exit

**Last Exit** is an asymmetric top-down multiplayer escape game prototype. Eight contestants search a procedurally generated diamond arena for power cells they can charge and extract with. Three gladiators use tracking and mobility kits and a fast-travel network to hunt them as a hazard wall forces the match eastward.

The prototype supports local and LAN play, match replays, and browser labs for building maps and testing physics.

![A contestant traversing a generated arena with six equipment slots and the power-cell objective, closing on the directed spectator view](media/last-exit-demo.gif)

*Live match capture ([media/last-exit-demo.mp4](media/last-exit-demo.mp4), recorded with `npm run demo`).*

![The Map Lab at /dev/map inspecting a generated 12x6 diamond arena and contestant versus hunter routes](media/map-lab.png)

*The integrated Map Lab (`/dev/map`), showing a generated `12 × 6` arena, core element report, and measured contestant vs. hunter routes.*

---

## Quick Start (Host and Client)

Install **Node.js 24.15.0 or newer** and **Rust via `rustup`**. The development command builds the Rust core and network edge using the [pinned toolchain](rust/rust-toolchain.toml).

On Windows, Rust also needs the **Visual Studio C++ Build Tools** (the "Desktop development with C++" workload, or at least its MSVC x64/x86 toolset and a Windows SDK; VS Code is not enough). Without them the first build fails with ``linker `link.exe` not found``. On a fresh machine, run the setup script first. It checks Node, rustup and those tools, installs or repairs what is missing with `winget` and the Visual Studio Installer after asking, then runs the two `npm ci` commands below and builds the core once. It does not start the game.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\setup-windows.ps1
```

`npm run setup:windows` runs the same script for anyone who already has npm. Otherwise, install the prerequisites yourself and run:

```powershell
npm ci
npm --prefix map/macro ci
npm run dev
```

Open the URL printed by the server—normally `http://127.0.0.1:3100` (or the next free port up to `3109`). Setting `PORT` in the environment or in an untracked `.env.local` beside `package.json` binds that exact port and stops if it is busy (`PORT=0` picks any free port). Keep the server running while playing; `Ctrl+C` stops it and finalizes active recordings.

Run `npm run dev:preview` to play all compatible experiments in the current content batch before recapture. See [playtest settings](docs/22.3-server.md#region-playtests).

Opening the base URL creates a private lobby. Choose your role and kit, share the arena link, and move around the waiting yard while the arena generates. Click **Start match** when ready. Bots fill unclaimed slots. Use **Lobbies → Auto** for shared matchmaking. [Lobbies and the waiting yard](docs/22.5-lobbies-and-matchmaking.md#before-the-match-starts)

### Playing on a Local Network (LAN)

To host a match that other devices on your local network can join:

```powershell
npm run dev:lan
```

If Windows asks, allow Node.js through the firewall on private networks. The host opens one of the printed LAN URLs (for example `http://192.168.1.25:3100`), then copies the arena link from the lobby or top bar. Each client opens that shared room link in a desktop or mobile browser to join the same match; late joiners take over available bots. LAN mode is for local networks only and does not configure public internet hosting ([28](docs/28-operational-limits.md)).

---

## How a Match Works

- **Objective.** Find a power cell, press `E` at a charger, and stand still for five seconds to charge it. Carry it east and press `E` at extraction before time runs out or the hazard wall catches you. Contestants compete for three shared extraction slots. [Power cells](docs/14-match-rules.md#power-cells)
- **Equipment.** Contestants have six inventory slots (`1`–`6`). Drag items to rearrange or drop them. Weapons use finite ammunition. Medkits and shields stack, and each power cell takes its own slot. [Equipment and inventory](docs/14-match-rules.md#equipment-and-inventory)
- **Gladiators.** Choose **Warden**, **Specter**, **Striker**, or **Hook** in the lobby. Use `Q` for your kit ability and `E` at a transit station to fast-travel. If eliminated, you keep your upgrades. After a short wait, you redeploy once a safe station is available. [Transit](docs/14-match-rules.md#transit), [redeployment](docs/14-match-rules.md#contestant-pvp-bots-spawns-and-gladiator-respawn)
- **Sight.** Roofs hide actors and loot from outside. Windows pass sight and gunfire but block movement and item reach. The contestant minimap shows discovered areas. [Information rules](docs/15-information-rules.md)

Full keyboard, mouse, touch, spectating, replay, and diagnostic controls are in [**README.controls.md**](README.controls.md). Authoritative match rules and selectable content sets live in [**docs/14-match-rules.md**](docs/14-match-rules.md).

---

## Development at a Glance

Node hosts rooms at 20 Hz. The Rust core owns the match tick and Rapier 2D physics, and the Phaser client loads the same WebAssembly module for local prediction. The Rust edge handles WebTransport and its WebSocket fallback. TypeScript in `shared/` connects the hosts to the core and defines shared contracts. The generation chain in `map/` builds the arenas. [Architecture](docs/27-rust-path.md#boundaries), [map generation](docs/50-map-generation.md)

`npm run dev` serves the Developer Portal at `/dev`. Start with the [authoring guide](README.authoring.md) for labs and tools, the [forking guide](README.forking.md) for verification, or the [documentation index](docs/00-index.md) for subsystem details.

---

## Contributing and Direction

**Contributions:** External pull requests and contributions are not currently accepted. The public GitHub repository is a read-only mirror of the development repository on Forgejo ([34.1](docs/34.1-worktree-setup-and-github.md#github)).

The next major gameplay effort is the loot rework. Room hosting and development tools are also on the roadmap. [Roadmap](docs/41-roadmap.md), [accepted features](docs/13-accepted-features.md)

---

## More Paths

- **Controls, replays, spectating, and diagnostics:** [README.controls.md](README.controls.md)
- **Content authors (labs, tile libraries, region builders, CLI & MCP tools):** [README.authoring.md](README.authoring.md) and [map/macro/README.md](map/macro/README.md)
- **Forking and extending the project (repository tree, verification, licensing):** [README.forking.md](README.forking.md)
- **Maintainers' and agents' workflow:** [docs/34-forgejo-workflow.md](docs/34-forgejo-workflow.md) and [AGENTS.md](AGENTS.md)
- **Full documentation index:** [docs/00-index.md](docs/00-index.md)

---

## License

Original code and assets are licensed under the [MIT License](LICENSE). Redistributed third-party libraries retain their own licenses and notices in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) (served at `/third-party-notices.txt`); see [docs/21.1-third-party-licenses.md](docs/21.1-third-party-licenses.md).
