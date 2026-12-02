import type { NumericPhysicsBody } from '../physics/types.ts';
import { publishedListText, wholeListText } from './published-list-text.ts';

// Frame-store lists and their frozen records are shared across completed ticks.
const published = new WeakSet<readonly NumericPhysicsBody[]>();

export function publishBodies(list: readonly NumericPhysicsBody[]): void {
  published.add(list);
}

export function bodiesText(list: readonly NumericPhysicsBody[]) {
  // The writer keeps the latest joined text. Older frames need only their cached records.
  return published.has(list) ? publishedListText(list, false) : wholeListText(list);
}
