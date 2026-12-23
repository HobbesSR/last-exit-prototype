// Builds the Rust core to WASM (docs/27). The module is a build output, never committed: every host
// builds its own, and tests/math.test.js's digests check that it computes what shared/math.ts does.
// Its bytes need not match another machine's; its results must.
//
//   npm run core:build    build it; Cargo makes this a no-op when nothing changed
//
// Callers import buildCore, which builds once per process and returns the module's path.
//
// Two modules come of it (docs/27.5): the core, which the browser loads, and the room crate's, which holds the core and what a
// match sends, for Node. Each one's bytes also go into a generated TypeScript module that shared/core.ts imports, so Node and
// the browser load theirs the same way: no file read in one host and fetch in the other (docs/27).
//
// BOUNDARY names each module's boundary by a hash, which the module's embedded bytes carry too, so shared/core.ts refuses a stale one.
//
// LAYOUTS, ROOM_LAYOUTS and WIRE are the committed TypeScript halves of the core's and the room crate's boundaries
// (tools/generate-layouts.mjs) and of the wire schema (tools/generate-wire.mjs), which the room crate declares. Only the command writes them;
// buildCore refuses a stale one, so a test run or CI cannot repair a file nobody committed.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describeBoundary, generateLayouts } from './generate-layouts.mjs';
import { generateWire } from './generate-wire.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
/** Where Cargo writes the module. */
export const CORE_WASM = path.join(root, 'rust/target/wasm32-unknown-unknown/release/last_exit_core.wasm');
/** The room crate's module, which Node loads: every core export, and what a match sends its viewers. */
export const ROOM_WASM = path.join(root, 'rust/target/wasm32-unknown-unknown/release/last_exit_room.wasm');
/** Each module's bytes as base64, for shared/core.ts. Ignored by git. */
const CORE_EMBEDDED = path.join(root, 'shared/core-wasm.generated.ts'), ROOM_EMBEDDED = path.join(root, 'shared/room-wasm.generated.ts');
/** Each module's boundary in TypeScript: types, writers and readers, generated from its own description. Committed. */
export const LAYOUTS = path.join(root, 'shared/simulation/tick-layout.generated.ts');
export const ROOM_LAYOUTS = path.join(root, 'shared/simulation/room-layout.generated.ts');
/** The wire schema's descriptor and tables, generated from the room crate's declarations. Committed. */
export const WIRE = path.join(root, 'shared/wire-schema.generated.ts');
/** Each module's boundary, hashed. Committed. */
export const BOUNDARY = path.join(root, 'shared/core-boundary.generated.ts');

let built = false;

export function buildCore({ writeLayouts = false } = {}) {
  if (built) return CORE_WASM;
  const result = spawnSync('cargo', ['build', '--locked', '--release', '-p', 'last-exit-core', '-p', 'last-exit-room', '--target', 'wasm32-unknown-unknown'],
    { cwd: path.join(root, 'rust'), stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8' });
  if (result.error) throw new Error(`cannot run cargo (${result.error.message}); install the toolchain rust/rust-toolchain.toml names`);
  if (result.status !== 0) throw new Error(`building the core failed:\n${result.stderr}${missingLinkerHint(result.stderr)}`);
  const bytes = readFileSync(CORE_WASM), room = readFileSync(ROOM_WASM);
  const boundary = boundariesOf(bytes, room);
  embed(CORE_EMBEDDED, 'the core\'s', bytes, boundary.core);
  embed(ROOM_EMBEDDED, 'the room crate\'s', room, boundary.room);
  for (const [file, source] of [[LAYOUTS, layoutsOf(bytes)], [ROOM_LAYOUTS, roomLayoutsOf(room)], [WIRE, wireOf(room)], [BOUNDARY, boundarySource(boundary)]]) {
    if (writeLayouts) replace(file, source);
    else if (!existsSync(file) || readFileSync(file, 'utf8') !== source)
      throw new Error(`${path.relative(root, file)} is not what the Rust declares; run npm run core:build and commit the result`);
  }
  built = true;
  return CORE_WASM;
}

/** A fresh Windows host without the Visual Studio C++ Build Tools or the Windows SDK fails here with a page of Cargo output; say what to do. */
function missingLinkerHint(stderr) {
  if (!/linker `link\.exe` not found|LNK1181[^\n]*'(?:kernel32|advapi32|ntdll|ws2_32|userenv|bcrypt|ucrt|msvcrt)\.lib'/i.test(stderr)) return '';
  return '\nThe MSVC linker or the Windows SDK is missing (VS Code provides neither). Install the Visual Studio C++ Build Tools with\n'
    + '  powershell -NoProfile -ExecutionPolicy Bypass -File .\\tools\\setup-windows.ps1\n'
    + 'or see Quick Start in README.md.\n';
}

/** The generated layouts a core module's bytes describe. */
export function layoutsOf(bytes) { return generateLayouts(describeBoundary(exportsOf(bytes))); }
/** The generated wire schema a room module's bytes describe. */
export function wireOf(bytes) { return generateWire(roomText(bytes, 0)); }
/** The generated layouts of a room module's own boundary. */
export function roomLayoutsOf(bytes) { return generateLayouts(roomText(bytes, 1), 'rust/room'); }
/** One of the room module's descriptions (`room_text`, rust/room/src/exports.rs). */
function roomText(bytes, which) {
  const room = exportsOf(bytes), at = room.room_text(which) >>> 0, length = room.room_text_length(which) >>> 0;
  return JSON.parse(new TextDecoder().decode(new Uint8Array(room.memory.buffer, at, length)));
}
/** What JavaScript must agree on with each module, hashed: its layouts, and its exports' names and argument counts. */
export function boundariesOf(core, room) {
  // Both hold the core, so one generated file serves both; a pair built apart, or a feature only one enables, would not match it.
  const tick = layoutsOf(core);
  if (layoutsOf(room) !== tick) throw new Error('the core and the room module describe different tick layouts; build both from the same source');
  const of = (bytes, layouts) => {
    const calls = Object.entries(exportsOf(bytes)).map(([name, value]) => `${name}/${typeof value === 'function' ? value.length : ''}`).sort();
    return createHash('sha256').update(JSON.stringify([...layouts, calls])).digest('hex').slice(0, 16);
  };
  return { core: of(core, [tick]), room: of(room, [tick, roomLayoutsOf(room), wireOf(room)]) };
}
export const boundarySource = ({ core, room }) => `// Generated by tools/build-core.mjs from each module's layouts and exports; do not edit (docs/27.5).
// In a merge conflict, take either side and run \`npm run core:build\`.
export const BOUNDARY = Object.freeze({ core: '${core}', room: '${room}' });
`;
const exportsOf = bytes => new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;

function embed(file, whose, bytes, boundary) {
  replace(file, `// Generated by tools/build-core.mjs from ${whose} WASM module; do not edit or commit (docs/27).\n`
    + `export const WASM_BOUNDARY = '${boundary}';\nexport const WASM_BASE64 = '${bytes.toString('base64')}';\n`);
}

/** Rewrite a generated file only when its text changed, through a rename, so a concurrent reader sees a whole file. */
function replace(file, source) {
  if (existsSync(file) && readFileSync(file, 'utf8') === source) return;
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, source);
  renameSync(temporary, file);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(`built ${path.relative(root, buildCore({ writeLayouts: true }))}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
