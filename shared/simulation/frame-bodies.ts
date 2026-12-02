import type { NumericPhysicsBody } from '../physics/types.ts';

// Frame-store lists and their frozen records are shared across completed ticks.
const published = new WeakSet<readonly NumericPhysicsBody[]>();

export function publishBodies(list: readonly NumericPhysicsBody[]): void {
  published.add(list);
}

export function isPublishedBodies(list: readonly NumericPhysicsBody[]): boolean {
  return published.has(list);
}
