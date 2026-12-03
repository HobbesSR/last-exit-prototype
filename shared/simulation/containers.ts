import type { BodySpec } from '../physics/types.ts';
import type { Container, ContainerId, ContainerKind } from '../types.ts';

// Loot containers in a match (#1468, 17.8 LR8). A container is a pushable dynamic body like a crate prop, which an
// actor opens once through the core's interact and which then stays, shown open. Its contents are rolled by the core
// when it opens (`rust/core/src/tick/loot.rs`).

/**
 * Each kind's body, as half extents and material. PLACEHOLDERS: the values are guesses sized against the crate prop
 * (`worldPhysics.prop`, hx 24, hy 12, mass 2), to be tuned by whoever draws and plays them. No test asserts them.
 */
export const CONTAINER_BODIES: Readonly<Record<ContainerKind, { hx: number; hy: number; mass: number; friction: number; linearDamping: number; angularDamping: number }>> = {
  'gun-case': { hx: 18, hy: 8, mass: 1.5, friction: 0.4, linearDamping: 2, angularDamping: 2 },
  'ammo-canister': { hx: 12, hy: 9, mass: 1.5, friction: 0.4, linearDamping: 2, angularDamping: 2 },
  'starred-case': { hx: 26, hy: 12, mass: 3, friction: 0.4, linearDamping: 2, angularDamping: 2 },
};

/** A container's body spec at its authored place: a dynamic box in the prop collision group. */
export function containerBody(container: Container): BodySpec {
  const profile = CONTAINER_BODIES[container.kind];
  if (!profile) throw new RangeError(`tick-match: container ${container.id} has an unknown kind ${String(container.kind)}`);
  return { id: `container:${container.id}`, kind: 'prop', shape: { kind: 'box', hx: profile.hx, hy: profile.hy }, x: container.x, y: container.y, angle: 0,
    mass: profile.mass, friction: profile.friction, linearDamping: profile.linearDamping, angularDamping: profile.angularDamping };
}

/**
 * A container's ID in the draw's JSON key text and the setup's words: printable ASCII with no quote or backslash, so the
 * core's `["<id>","tier"]` equals `JSON.stringify([id, 'tier'])` without escaping. Throws a `RangeError` otherwise.
 */
export function checkContainerIds(containers: readonly Container[]): void {
  const seen = new Set<ContainerId>();
  for (const { id } of containers) {
    if (typeof id !== 'string' || !/^[\x20\x21\x23-\x5b\x5d-\x7e]+$/.test(id)) throw new RangeError(`tick-match: container ID ${JSON.stringify(id)} is not printable ASCII without a quote or backslash`);
    if (seen.has(id)) throw new RangeError(`tick-match: duplicate container ID ${id}`);
    seen.add(id);
  }
}
