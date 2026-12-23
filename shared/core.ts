/**
 * The one loader for the Rust core (`rust/core`, docs/27), shared by Node and the browser.
 * `initCore` instantiates a module `tools/build-core.mjs` embeds, once per process (per thread in
 * the server's room workers), before anything uses it: shared code cannot await mid-tick.
 *
 * There are two modules (docs/27.5 "Two WASM modules from one core"): the core, for the browser, and the room crate's, which
 * holds the same core and what a match sends its viewers, for a host that runs matches. That is Node, and a page that asks
 * with `initRoom`. A process or page loads one of them, never both.
 * `loadCore` takes bytes directly, for tests that load a module of their own.
 *
 * The module is a build output, never committed: each host builds its own (docs/27).
 */

import { BOUNDARY } from './core-boundary.generated.ts';

// The project's lib is ES2023 without the DOM, which is where TypeScript declares WebAssembly.
// Both hosts have it; this names only what the loader uses.
declare const WebAssembly: {
  instantiate(bytes: ArrayBuffer | ArrayBufferView, imports: object): Promise<{ instance: { exports: object } }>;
};

/** The production contract: memory and buffer entry points only, never per-scalar calls (docs/27). */
export interface CoreExports {
  readonly memory: { readonly buffer: ArrayBuffer };
  /** A buffer of `bytes` in WASM memory for JavaScript to fill, and its release. */
  core_alloc(bytes: number): number;
  core_free(pointer: number, bytes: number): void;
  /** Validate uploaded navigation and take ownership of both buffers on success. */
  runtime_navigation_new(primary: number, primaryLength: number, contestant: number, contestantLength: number,
    width: number, height: number, tileSize: number, cols: number, rows: number, gateCount: number,
    gladiatorClearance: number, contestantClearance: number): number;
  runtime_navigation_free(navigation: number): void;
  // Sight casting (`rust/core/src/sight.rs`), driven by `shared/sight-core.ts`.
  sight_index_new(segments: number, segmentCount: number, grid: number, gridLength: number,
    through: number, throughCount: number, throughOffsets: number, obstacleCount: number, throughGrid: number, throughGridLength: number): number;
  sight_index_free(index: number): void;
  sight_index_points(index: number): number;
  sight_index_tests(index: number): number;
  gate_set_new(edges: number, edgeCount: number, offsets: number, gateCount: number, boxes: number, grid: number, gridLength: number): number;
  gate_set_free(gates: number): void;
  gate_set_open(gates: number): number;
  gate_set_locked(gates: number): number;
  visibility_polygon(index: number, gates: number, x: number, y: number, radius: number): number;
  // Discovery (`rust/core/src/discovery.rs`), driven by `shared/discovery.ts` through `shared/sight-core.ts`.
  discovery_map_new(constants: number, inside: number, cellCount: number, landmarks: number, landmarkCount: number,
    roofs: number, roofWords: number, buildings: number, buildingCount: number, crowns: number, crownCount: number): number;
  discovery_map_free(map: number): void;
  discovery_input(map: number, len: number): number;
  discovery_sample(map: number, index: number, gates: number): number;
  fog_query_new(roofs: number, roofWords: number, buildings: number, buildingCount: number, crowns: number, crownCount: number): number;
  fog_query_free(query: number): void;
  fog_query_run(query: number, index: number, outdoorGates: number, indoorGates: number, eyeX: number, eyeY: number,
    outdoorRadius: number, indoorRadius: number, xy: number, count: number, polygon: number, polygonCount: number): number;
  // Collision (`rust/core/src/collision.rs`, #1233), through `shared/sight-core.ts`, with sight's index and gate set.
  collision_map_new(constants: number, occupied: number, cellCount: number, colliders: number, colliderWords: number,
    offsets: number, colliderCount: number, grid: number, gridLength: number): number;
  collision_map_free(map: number): void;
  /** 1 when clear; `flags` bit 1 ignores gates, bit 2 is a projectile's test. */
  can_occupy(map: number, gates: number, x: number, y: number, radius: number, flags: number): number;
  /** `lineClear` and `reachClear`: the ray-edge tests made, doubled, plus 1 when clear. */
  line_clear(index: number, gates: number, ax: number, ay: number, bx: number, by: number): number;
  reach_clear(index: number, gates: number, ax: number, ay: number, bx: number, by: number): number;
  /** For the parity check with `shared/playable-area.ts` and `shared/shape-queries.ts` only. */
  collision_inside(map: number, x: number, y: number, radius: number): number;
  collision_depth(map: number, collider: number, x: number, y: number, radius: number): number;
  // One prediction island, stepped by hand: the solver witness of `tests/physics-openings.test.js` and `physics-world.browser.mjs`.
  prediction_new(words: number, length: number): number;
  prediction_free(island: number): void;
  prediction_step(island: number, x: number, y: number, acceleration: number, observe: number): number;
  // The local player's prediction (`rust/core/src/tick/prediction.rs`, #2178), through `shared/physics/predictor-core.ts`.
  predictor_new(words: number, length: number): number;
  predictor_free(predictor: number): void;
  predictor_correct(predictor: number, words: number, length: number): number;
  predictor_input(predictor: number, words: number, length: number): number;
}

/** The generated modules holding each WASM module's bytes; named through variables so tsc need not find them. */
const EMBEDDED = { core: './core-wasm.generated.ts', room: './room-wasm.generated.ts' };
/** The module this process or page loads, chosen by the first caller. */
let loaded: { module: keyof typeof EMBEDDED; core: Promise<CoreExports> } | undefined;

function load(module: keyof typeof EMBEDDED): Promise<CoreExports> {
  loaded ??= { module, core: (import(EMBEDDED[module]) as Promise<{ WASM_BASE64: string; WASM_BOUNDARY: string }>).then(
    ({ WASM_BASE64, WASM_BOUNDARY }) => { checkBoundary(module, WASM_BOUNDARY); return loadCore(decodeBase64(WASM_BASE64)); },
    error => { throw new Error(`the ${module} module is not built (npm run core:build): ${(error as Error).message}`); }) };
  return loaded.core;
}

/**
 * The process's one core, instantiated once and shared by every caller. It only loads; which sight a game uses is given
 * to the game (`createGame`).
 */
export function initCore(): Promise<CoreExports> {
  return loaded?.core ?? load('process' in globalThis ? 'room' : 'core');
}

/** The same, for a host that runs matches. A page calls it before anything loads the core, which could not send a match's views. */
export async function initRoom(): Promise<CoreExports> {
  if (loaded?.module === 'core') throw new Error('this page has loaded the core module, and a match needs the room module (initRoom before initCore)');
  return load('room');
}

/**
 * The module's bytes from its base64. A plain loop: `Uint8Array.from(text, mapper)` iterates the 4 MB string
 * through a callback per character, which took 270 ms and left about 70 MB of process memory behind in every
 * process and room thread that loads the core; this takes 10 ms and 9 MB (#1332).
 */
function decodeBase64(base64: string): Uint8Array {
  const text = atob(base64), bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

/**
 * Refuses a module built for another boundary than this source has: its layouts, or its exports' names or argument counts,
 * differ (docs/27.5 stage 7). `tools/build-core.mjs` derives both sides, so nobody raises a version.
 */
export function checkBoundary(module: keyof typeof BOUNDARY, built: string): void {
  if (built !== BOUNDARY[module])
    throw new Error(`the ${module} module was built for boundary ${built}, and this source has ${BOUNDARY[module]}; rebuild it (npm run core:build)`);
}

/** Instantiates a module. */
export async function loadCore(bytes: ArrayBuffer | ArrayBufferView): Promise<CoreExports> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports as unknown as CoreExports;
}
