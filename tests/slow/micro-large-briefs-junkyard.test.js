import test from 'node:test';
import assert from 'node:assert/strict';
import { OWN_FILE, byType, checkLargeBriefs } from '../helpers/large-briefs.js';

// Exercise the 69-portal and 4,752-cell Junkyard extremes separately (#1965).
for (const type of OWN_FILE) test(`large briefs: ${type} builds what the larger sizes hand it`, () => {
  assert.ok(byType.has(type), `the stored briefs hold a ${type} brief`);
  checkLargeBriefs(type, byType.get(type));
});
