#!/usr/bin/env node
/**
 * Bakes the arena curve (55, #2225): one quarter of the superellipse |u|^p + |v|^p = 1, as points from
 * its eastern tip to its southern one, in half-extents of the map. Generation can't raise to a fractional
 * power (`tests/math.test.js`), so it reads these points and never the formula.
 *
 *   node map/tools/bake-arena-curve.mts [--exponent 1.3]
 */
import fs from 'node:fs';

const POINTS = 129;
const at = process.argv.indexOf('--exponent');
const exponent = at < 0 ? 1.3 : Number(process.argv[at + 1]);
if (!(exponent >= 1 && exponent <= 2)) throw new Error('--exponent takes 1 (a diamond) to 2 (an ellipse)');
const round = (n: number) => Math.round(n * 1e7) / 1e7;
const points = Array.from({ length: POINTS }, (_, i) => {
  if (i === 0) return [1, 0];
  if (i === POINTS - 1) return [0, 1];
  const angle = (i / (POINTS - 1)) * Math.PI / 2, c = Math.cos(angle), s = Math.sin(angle);
  const reach = (c ** exponent + s ** exponent) ** (-1 / exponent);
  return [round(c * reach), round(s * reach)];
});
const file = new URL('../macro/content/arena-curve.json', import.meta.url);
fs.writeFileSync(file, `{\n  "exponent": ${exponent},\n  "points": [\n${points.map(p => `    ${JSON.stringify(p)}`).join(',\n')}\n  ]\n}\n`);
process.stdout.write(`${POINTS} points at exponent ${exponent}\n`);
