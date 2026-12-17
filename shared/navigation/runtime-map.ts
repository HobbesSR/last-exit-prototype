import { discoveryGrid } from '../discovery.ts';
import type { ActorSizes } from '../config/body.ts';
import { freeTilesFor } from './knowledge.ts';
import { packRuntimeNavigation } from './runtime-map-write.ts';
import type { CoreExports } from '../core.ts';
import type { CollisionMap, Role } from '../types.ts';

/** Upload and validate navigation. The returned handle owns its buffers until release. */
export function uploadRuntimeNavigation(core: CoreExports, map: CollisionMap, sizes: ActorSizes,
  primaryBytes: Uint8Array | (() => Uint8Array), contestantBytes?: () => Uint8Array,
  inspectPrimary?: (bytes: Uint8Array) => void) {
  let primary = 0, contestant = 0, pointer = 0, released = false;
  let primaryLength = 0, contestantLength = 0;
  const release = () => {
    if (released) return;
    released = true;
    if (pointer) core.runtime_navigation_free(pointer);
    else {
      if (primary) core.core_free(primary, primaryLength);
      if (contestant) core.core_free(contestant, contestantLength);
    }
  };
  try {
    [primary, primaryLength] = upload(core, primaryBytes);
    if (contestantBytes) [contestant, contestantLength] = upload(core, contestantBytes);
    const { size, cols, rows } = discoveryGrid(map);
    pointer = core.runtime_navigation_new(primary, primaryLength, contestant, contestantLength,
      map.width, map.height, size, cols, rows, map.gates.length,
      sizes.gladiator.clearance, sizes.contestant.clearance) >>> 0;
    if (!pointer) throw new RangeError('Invalid runtime navigation (core)');
    // A synchronous view of the validated package, while this handle still owns it.
    inspectPrimary?.(new Uint8Array(core.memory.buffer, primary, primaryLength));
    return { pointer, release };
  } catch (error) {
    release();
    throw error;
  }
}

/** Build both layers and use either archived sections or the map's attached graph. */
export function createRuntimeNavigation(core: CoreExports, map: CollisionMap, sizes: ActorSizes, inspectPrimary?: (bytes: Uint8Array) => void,
  graphSections?: readonly Uint8Array[] | null) {
  // Integral bounds keep every clipped point on the compact tile's exact coordinate grid.
  if (Number.isInteger(map.width) && Number.isInteger(map.height)) {
    const layer = (role: Role, includeGraph: boolean) =>
      packRuntimeNavigation(map, [freeTilesFor(map, sizes[role], false)], { compact: true, includeGraph, graphSections });
    return uploadRuntimeNavigation(core, map, sizes, () => layer('gladiator', true), () => layer('contestant', false), inspectPrimary);
  }
  const layers = (['gladiator', 'contestant'] as const).map(role => freeTilesFor(map, sizes[role], false));
  return uploadRuntimeNavigation(core, map, sizes, packRuntimeNavigation(map, layers, { graphSections }), undefined, inspectPrimary);
}

function upload(core: CoreExports, source: Uint8Array | (() => Uint8Array)): [number, number] {
  const bytes = typeof source === 'function' ? source() : source;
  const pointer = core.core_alloc(bytes.byteLength) >>> 0;
  if (!pointer) throw new RangeError('could not allocate runtime navigation');
  try {
    new Uint8Array(core.memory.buffer, pointer, bytes.byteLength).set(bytes);
    return [pointer, bytes.byteLength];
  } catch (error) {
    core.core_free(pointer, bytes.byteLength);
    throw error;
  }
}
