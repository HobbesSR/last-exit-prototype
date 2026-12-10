# 24. Networking: the WIRE_VERSION history (archived 2026-12-10)

Moved out of "Wire protocol and middleware boundary" in [24](../../24-networking-privacy.md) with its wording intact (only link paths were made relative to this folder), under #1755 (docs pass follow-up F5). Each passage below narrates what a `WIRE_VERSION` bump added, from version 6 to 31. The passages also state rules that are still current; the live statement is 24 "Wire protocol and middleware boundary", and the version value is `WIRE_VERSION` in `shared/protocol.ts`.

## The paragraph on `GET /api/health` and `GET /api/client-config`, versions 6 to 16

`GET /api/health` reports `rulesVersion`, `physicsVersion` and `wireVersion` under explicit names (replacing the ambiguous `version` field), and counts the split delivery's `fast` messages and their overflow ([24.5](../../24.5-transport.md#stage-3s-contracts) "Overflow"). `GET /api/client-config` reports `wireVersion` and the server's `devTools` policy (`none`, `owner`, `all`) alongside its deploy defaults and `presentation` so the browser checks `wireVersion` skew and learns whether open rooms are listed once on startup rather than polling `/api/health` on every room refresh. It also carries `webTransport`, the Rust edge's port and certificate hash when one is linked, or null ([24.5](../../24.5-transport.md#stage-1s-contracts)); adding it took `WIRE_VERSION` 6 → 7 (#1095). Inputs on WebTransport datagrams took it to 8 ([24.5](../../24.5-transport.md#stage-2s-contracts)), and fast state on them, with the `fast` and `slow` messages and acknowledgements on the input datagrams, to 9 ([24.5](../../24.5-transport.md#stage-3s-contracts)), and the edge's datagram send with the client's apply, which a version-9 page cannot read, to 10. Rounding the fast part (24.2 decision 3) took it to 11; for those fields a rebuilt fast frame equals the projection as transmitted (24.2 "Quantization boundary"). The input's nominated interaction target (below) took it to 12; the tick cutover takes it to 13 ([27.2](../../27.2-tick-architecture.md)); compressing `welcome` and `ready` envelopes (`GZIP_FORMAT`, #1201) takes it to 14. Loot containers (#1468) take it to 15. A body's owner may now be `container`, with its core number in map order, its variant (`gun-case`, `starred-case` or `ammo-canister`) and whether it is open. An input may nominate `{ kind: 'container', id }`. Containers are projected by reach, as props are, and never carry their roll. The public map payload withholds `GameMap.containers`, which recordings keep. The #1463 batch takes `WIRE_VERSION` to 16, combining #1475 (`rapier2d-f64`, so `Body` poses travel as `exact` numbers instead of `f32m`/`f32`) and #1487 (renamed `shotgun` weapon and `pistol`/`automatic`/`shotgun` ammo families, plus `ammo-canister`).

## Version 17

Wire version 17 adds the `smg` weapon model for `content-weapons-1` (#1522). The ammo family enum is unchanged.

## Version 31

Wire version 31 adds the `chain-link` obstacle kind to the map payload (#1715). The reload counter
added in version 30 keeps its existing encoding.
