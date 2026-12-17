import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { deserialize, serialize } from 'node:v8';
import { packTiles, unpackTile } from '../../shared/free-space.ts';
import { defaultActorSizes } from '../../shared/simulation/content.ts';
import { freeTilesFor } from '../../shared/navigation/knowledge.ts';
import { uploadRuntimeNavigation } from '../../shared/navigation/runtime-map.ts';
import { packRuntimeNavigation } from '../../shared/navigation/runtime-map-write.ts';
import { shapeOf } from '../../shared/shape.ts';

// Bump the key version when tile geometry, rounding, or triangulation changes.
const keyVersion = 1;
// Bump the file version when the payload or the worker tile encoding changes.
const magic = Buffer.from('Last Exit navigation tiles 1\n');
const digestLength = 32;
export const tileRoles = ['gladiator', 'contestant'];

function digest(bytes) {
  return createHash('sha256').update(bytes).digest();
}

export function readTileRevision(file) {
  try {
    return readFileSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
}

export function decodeTileRevision(bytes) {
  if (!bytes?.subarray(0, magic.length).equals(magic)) return;
  const checksumEnd = magic.length + digestLength;
  const payload = bytes.subarray(checksumEnd);
  if (!bytes.subarray(magic.length, checksumEnd).equals(digest(payload))) return;
  try {
    const { version, layers } = deserialize(payload);
    if (version === keyVersion && Array.isArray(layers) && layers.length === tileRoles.length &&
      layers.every(({ keys, packed }) => Array.isArray(keys) &&
        packed?.index instanceof Float64Array && packed.floats instanceof Float64Array &&
        packed.ints instanceof Int32Array && typeof packed.gates === 'string')) return layers;
  } catch {
    // A stale or damaged local cache must not prevent a full rebuild.
  }
}

export function buildTileRevision(map, previous) {
  // Hash each whole obstacle once. Selection and ground/door geometry come from the builder.
  const shapes = map.obstacles.map(obstacle => digest(JSON.stringify(shapeOf(obstacle))).toString('base64'));
  return tileRoles.map((role, layer) => {
    const old = previous?.[layer], keys = [];
    const clearance = defaultActorSizes()[role].clearance;
    let hits = 0;
    const tiles = freeTilesFor(map, defaultActorSizes()[role], false, (box, { window, obstacles, ground, doors }) => {
      // Sorting keeps multiplicity and permits reorderings without changing the key.
      const blockers = obstacles.map(index => shapes[index]).sort();
      const key = digest(JSON.stringify([box, window, clearance, blockers, ground, doors])).toString('base64');
      const cell = keys.push(key) - 1;
      if (key !== old?.keys[cell]) return;
      const tile = unpackTile(old.packed, box, clearance);
      if (tile) hits++;
      return tile;
    });
    return { keys, layer: tiles, hits };
  });
}

export function writeTileRevision(file, revision) {
  const layers = revision.map(({ keys, layer: { tiles, clearance, size, cols } }) =>
    ({ keys, packed: packTiles(tiles, clearance, size, cols) }));
  const payload = serialize({ version: keyVersion, layers });
  const bytes = Buffer.concat([magic, digest(payload), payload]);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, bytes, { flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
  return bytes.byteLength;
}

export function packTileRevisionNavigation(map, layers) {
  if (!Number.isInteger(map.width) || !Number.isInteger(map.height)) {
    throw new RangeError('Compact navigation requires integral map bounds');
  }
  return layers.map((layer, index) =>
    packRuntimeNavigation(map, [layer], { compact: true, includeGraph: index === 0 }));
}

/** Prepare navigation for a local, repeated map workflow and publish the next cache after validation. */
export function prepareTileRevisionNavigation(core, map, file) {
  const revision = buildTileRevision(map, decodeTileRevision(readTileRevision(file)));
  const [primary, contestant] = packTileRevisionNavigation(map, revision.map(entry => entry.layer));
  const handle = uploadRuntimeNavigation(core, map, defaultActorSizes(), primary, () => contestant);
  try {
    writeTileRevision(file, revision);
    return handle;
  } catch (error) {
    handle.release();
    throw error;
  }
}
