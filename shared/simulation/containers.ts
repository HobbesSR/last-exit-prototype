import { TRUNK_LOOT, TRUNK_MARKER_OFFSET } from '../map/trunk.ts';
import type { BodySpec } from '../physics/types.ts';
import { ACTOR_MASS } from './body-templates.ts';
import type { Container, ContainerId, ContainerKind, Obstacle } from '../types.ts';

// Append after moving cases so their existing IDs and body order are stable.
type Trunk = Extract<Container, { kind: 'trunk' }>;
export function trunkContainers(obstacles: readonly Obstacle[]): Trunk[] {
  const normals = { E: [1, 0], W: [-1, 0], S: [0, 1], N: [0, -1] } as const;
  const trunks: Trunk[] = [];
  for (const o of obstacles) {
    const use = o.interaction;
    if (use?.kind !== 'trunk' || use.table === undefined) continue;
    if (!Object.hasOwn(TRUNK_LOOT, use.table)) throw new RangeError(`Unknown trunk loot preset: ${use.table}`);
    const preset = TRUNK_LOOT[use.table];
    const [x, y] = normals[use.side];
    trunks.push({ id: String(o.id) as ContainerId, kind: 'trunk', normal: { x, y },
      x: o.x + o.w / 2 + x * (o.w / 2 + TRUNK_MARKER_OFFSET), y: o.y + o.h / 2 + y * (o.h / 2 + TRUNK_MARKER_OFFSET),
      schedule: preset.schedule, labels: [...(use.labels ?? preset.labels)] });
  }
  return trunks;
}

// Loot containers in a match (#1468, 17.8 LR8). A case is a pushable dynamic body like a crate prop, which an
// actor opens once through the core's interact and which then stays, shown open. Its contents are rolled by the core
// when it opens (`rust/core/src/tick/loot.rs`).

/**
 * Each kind's body, as half extents and material. PLACEHOLDERS, to be tuned by whoever draws and plays them; no test
 * asserts them. Builders fit container sites to each kind's authored footprint (`CONTAINER_FOOTPRINTS`,
 * `map/kernel/contract.ts`), not to these extents (#1535): a body tuned within its footprint moves no map, and the live
 * map refuses a body larger than its footprint.
 * After Corey's 2026-12-03 playtest (#1531, 17.8), each kind is larger in both dimensions than any item it can spill as
 * drawn: a 24-unit tile with its border, and a weapon's tier pips below it, about 27 by 34. Masses are fractions of an
 * actor's: canister 1/8, gun case 1/4, starred case 1/2. Ground friction is the damping floor drag scales: at 12, a
 * shoved case slides about 15 units where it slid about 85 at the crate prop's 2, while a contestant still pushes it
 * at walking pace.
 */
export const CONTAINER_BODIES: Readonly<Record<ContainerKind, { hx: number; hy: number; mass: number; friction: number; linearDamping: number; angularDamping: number }>> = {
  'gun-case': { hx: 26, hy: 19, mass: ACTOR_MASS / 4, friction: 0.4, linearDamping: 12, angularDamping: 12 },
  'ammo-canister': { hx: 18, hy: 16, mass: ACTOR_MASS / 8, friction: 0.4, linearDamping: 12, angularDamping: 12 },
  'starred-case': { hx: 32, hy: 22, mass: ACTOR_MASS / 2, friction: 0.4, linearDamping: 12, angularDamping: 12 },
};

/**
 * A container's body spec at its authored place: a dynamic box in the prop collision group, at its turn's angle. The box
 * keeps its local extents; only the angle turns (20.8, #1798).
 */
export function containerBody(container: Exclude<Container, { kind: 'trunk' }>): BodySpec {
  const profile = CONTAINER_BODIES[container.kind];
  if (!profile) throw new RangeError(`tick-match: container ${container.id} has an unknown kind ${String(container.kind)}`);
  return { id: `container:${container.id}`, kind: 'prop', shape: { kind: 'box', hx: profile.hx, hy: profile.hy }, x: container.x, y: container.y, angle: (container.turn ?? 0) * (Math.PI / 2),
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
