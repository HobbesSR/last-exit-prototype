import type { NumericPhysicsBody } from '../physics/types.ts';

// Frame-store lists and their frozen records are shared across completed ticks.
const published = new WeakSet<readonly NumericPhysicsBody[]>();
const recordJson = new WeakMap<NumericPhysicsBody, string>();

export function publishBodies(list: readonly NumericPhysicsBody[]): void {
  published.add(list);
}

/** Serialize frame-store publications by record identity; other lists retain array serialization semantics. */
export function bodiesJson(list: readonly NumericPhysicsBody[]): string {
  if (!published.has(list)) return JSON.stringify(list);
  // The writer keeps the latest full string. Older snapshots need only their individual records.
  return `[${list.map(body => {
    let text = recordJson.get(body);
    if (text === undefined) recordJson.set(body, text = JSON.stringify(body));
    return text;
  }).join(',')}]`;
}
