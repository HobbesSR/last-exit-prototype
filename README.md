# Last Exit

**Last Exit** is an open-source multiplayer escape game. Fifteen contestants race to charge batteries and reach three single-use exits. Three gladiators hunt them as a wall closes in.

Host a match for friends or play solo against bots. Build new regions in the browser, design kits and loot in code, or use the physics and networking to build a game of your own.

[![Sol finds a battery, charges it, survives a duel and escapes through an east-side exit](media/last-exit-showcase.gif)](media/last-exit-showcase.mp4)

[Watch Sol’s run with sound](media/last-exit-showcase.mp4) · 24s showcase (MP4)

| I want to… | Start here |
| --- | --- |
| Play | [Join a match](#join-a-match) · [Learn your role](#how-a-match-works) · [Controls](README.controls.md#match-controls) · [Replays](README.controls.md#replays) |
| Host and play | [Set up the server](#host-and-play) · [Start a local or LAN game](#start-a-game) |
| Create content | [Regions and physics](README.authoring.md#build-a-region) · [Gladiator kits](README.authoring.md#design-a-gladiator-kit) · [Loot](README.authoring.md#design-loot) |
| Contribute | [Direction and policy](#contributing-and-direction) · External submissions are closed |
| Start a fork | [Change the rules](README.forking.md#change-a-rule) · [Build a different game](README.forking.md#build-a-different-game) |

## Quick start (host and client)

### Join a match

Open your host’s **arena link** in a desktop or mobile browser. Choose **Contestant** or **Gladiator** in the lobby. Gladiators also pick a kit. Explore the waiting yard while the arena generates. The host starts the match.

If the match is underway, you can take over an available bot on your side. To find another game on the same server, choose **Lobbies → Auto**. [Lobbies and matchmaking](docs/22.5-lobbies-and-matchmaking.md#lobby-browser)

### Host and play

Only the host needs to install the game. Download or clone this repository, open a terminal in the folder that contains `package.json` and choose one setup path.

**Windows setup.** Run this in PowerShell. The script asks before installing or repairing prerequisites, installs dependencies and builds the Rust core. If you already have npm, `npm run setup:windows` runs the same script.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\setup-windows.ps1
```

**Manual setup.** Install **Node.js 24.15.0 or newer** and **Rust via rustup**. On Windows, include the Visual Studio **Desktop development with C++** workload with MSVC and a Windows SDK. Then install the dependencies.

```sh
npm ci
npm --prefix map/macro ci
```

### Start a game

- **Solo with bots.** Run `npm run dev`. Open the printed local URL, usually `http://127.0.0.1:3100`.
- **Friends on the same network.** Run `npm run dev:lan`. If Windows prompts, allow access on your private network. Open a printed LAN URL such as `http://192.168.1.25:3100`. In the lobby, choose **Copy link** and send that arena link to your friends.

The server URL opens a new private lobby. Pick your role and choose **Start match** when everyone’s in. Play begins when the map is ready. Bots fill empty seats. Keep the server running while you play. `Ctrl+C` stops it and finalizes recordings.

Both commands enable [in-match dev tools](README.controls.md#spectating-and-in-match-dev-view) for everyone on the server. [Server settings](README.forking.md#local-server-settings) · [Public deployment](docs/28-operational-limits.md#before-public-deployment)

## How a match works

- **[Contestants](README.controls.md#how-do-i-get-out)** need a battery and a way out. At a charger, press `E` or tap the hand button and stay still for three seconds. Do the same at an unused exit in the east. Other contestants can shoot you and beat you to an exit. Use a tool with either `Shift` key and reload a weapon with `R`.
- **[Gladiators](README.controls.md#how-do-i-catch-a-runner)** use transit stations to get ahead of the runners. Press `Left Shift` for your kit's signature and `Q` for its ultimate. If you fall, you keep your upgrades and can redeploy after a short wait at a safe station.
- **Both sides** play on a procedurally generated map. Roofs hide what’s inside. Windows let you see and shoot through them. The advancing wall forces everyone east.

[Match rules](docs/14-match-rules.md) · [Sight and concealment](docs/15-information-rules.md) · [Keyboard and touch controls](README.controls.md#match-controls)

## Create content

Where would you put cover for a runner who has to stand still for three seconds? Run `npm run dev` and open `/dev` on that server. Follow a route from spawn to exit in the **Map Lab**. Try your cover in the **Region Editor** and walk the approach as both hunter and runner.

![Map Lab showing a generated 12 × 6 arena and measured routes from a spawn to an exit](media/map-lab.png)

[Try the charger exercise](README.authoring.md#build-a-region) · [Explore the labs](README.authoring.md#browser-labs-catalog) · [Work on the tile library](map/macro/README.md)

## Build on Last Exit

Node hosts rooms at 20 Hz. The Rust core runs the match, bots and Rapier 2D physics. The Phaser client uses the same core through WebAssembly for movement prediction. A Rust network edge handles WebTransport and WebSocket connections. TypeScript in `shared/` connects these systems. The map generator lives in `map/`.

[Follow one button press through the code](README.forking.md#change-a-rule) · [Repository tree](README.forking.md#complete-repository-tree) · [Documentation index](docs/00-index.md)

## Contributing and direction

Last Exit is a playable prototype for local and LAN matches. The next priority is giving each region a distinct purpose and placing loot to match. Ideas for future updates include new regions with interactive objects and physics challenges, new gladiator kits and new loot. [Roadmap](docs/41-roadmap.md#order) · [Accepted features](docs/13-accepted-features.md)

**Outside contributions, including content submissions and pull requests, are currently closed.** You can [experiment locally](README.authoring.md) or [publish your own fork](README.forking.md). The public [GitHub repository](docs/34.1-worktree-setup-and-github.md#github) mirrors development on Forgejo. [Maintainer workflow](docs/34-forgejo-workflow.md) · [Agent instructions](AGENTS.md)

## License

Original code and assets use the [MIT License](LICENSE). Redistributed libraries retain their own [third-party notices](THIRD-PARTY-NOTICES.txt), also served at `/third-party-notices.txt`. [Licensing details](docs/21.1-third-party-licenses.md)
