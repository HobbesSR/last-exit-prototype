// Generate the depot fence's razor-wire coil (#1698; 29.4.1 "SVG art"): writes the `#pattern-over` group of
// public/assets/art/fence-depot.svg from a few numbers. The SVG it writes is the source the game reads; this is an
// authoring helper, to rerun when the coil should change in a way easier said in numbers than redrawn by hand.
//
//   node tools/art-gen/razor-coil.mjs [--turn 14] [--width 14] [--blades 0.3,0.7] [--blade-length 2.6] [--print]
//
// Seen from straight above, a coil is a sine wave. Each turn is two halves: the upper half (lit, `material.light`)
// crosses the line one way and the lower half (`material.dark`) crosses back. Each half is a cubic approximating
// half a cosine and carries trapezoid blades on both sides at the given fractions along it, lit as their half and
// drawn with it; the lower half and its blades come first, so the upper half lies over them.
// After running it, run node tools/inkscape-roundtrip.mjs and node tools/art-params.mjs, and commit what they write.
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const turn = +option('turn', 14), width = +option('width', 14);
const at = option('blades', '0.3,0.7').split(',').map(Number);
const blade = { length: +option('blade-length', 2.6), base: +option('blade-base', 0.9), tip: +option('blade-tip', 0.35) };
const stroke = { under: 1.2, over: 1.3 };
const colour = { under: '#3a2c22', over: '#c8ab92' };
// The cubic's control points sit this far along each half, giving a rounded crossing.
const control = 2.7 / 7;

const num = v => String(+v.toFixed(2));
const fixed = v => v.toFixed(2);
const half = turn / 2, a = width / 2;
const halves = {
  over: [[0, -a], [half * control, -a], [half * (1 - control), a], [half, a]],
  under: [[half, a], [half + half * control, a], [half + half * (1 - control), -a], [turn, -a]],
};
function point(c, t) {
  const u = 1 - t;
  const x = u ** 3 * c[0][0] + 3 * u * u * t * c[1][0] + 3 * u * t * t * c[2][0] + t ** 3 * c[3][0];
  const y = u ** 3 * c[0][1] + 3 * u * u * t * c[1][1] + 3 * u * t * t * c[2][1] + t ** 3 * c[3][1];
  const dx = 3 * u * u * (c[1][0] - c[0][0]) + 6 * u * t * (c[2][0] - c[1][0]) + 3 * t * t * (c[3][0] - c[2][0]);
  const dy = 3 * u * u * (c[1][1] - c[0][1]) + 6 * u * t * (c[2][1] - c[1][1]) + 3 * t * t * (c[3][1] - c[2][1]);
  const l = Math.hypot(dx, dy);
  return { x, y, tx: dx / l, ty: dy / l };
}
const path = c => `M${num(c[0][0])} ${num(c[0][1])} C${c.slice(1).map(p => `${num(p[0])} ${num(p[1])}`).join(' ')}`;
function blades(c, name, role, fill) {
  return at.flatMap((t, k) => {
    const { x, y, tx, ty } = point(c, t), nx = -ty, ny = tx;
    return [['a', 1], ['b', -1]].map(([side, s]) => {
      const pts = [[x - tx * blade.base, y - ty * blade.base], [x + tx * blade.base, y + ty * blade.base],
        [x + tx * blade.tip + s * nx * blade.length, y + ty * blade.tip + s * ny * blade.length],
        [x - tx * blade.tip + s * nx * blade.length, y - ty * blade.tip + s * ny * blade.length]];
      return `    <polygon id="${name}-${k + 1}${side}" data-role="${role}" points="${pts.map(([px, py]) => `${fixed(px)},${fixed(py)}`).join(' ')}" fill="${fill}"/>`;
    });
  });
}
const group = [
  '  <g id="pattern-over" fill="none">',
  `    <rect id="pattern-over-tile" x="0" y="${num(-a)}" width="${num(turn)}" height="${num(width)}"/>`,
  '    <!-- One turn of the coil. Its lower half and that half\'s blades first (in shade), then its upper half and blades. -->',
  `    <path id="coil-under" data-stroke-role="material.dark" d="${path(halves.under)}" stroke="${colour.under}" stroke-width="${stroke.under}"/>`,
  ...blades(halves.under, 'blade-under', 'material.dark', colour.under),
  `    <path id="coil-over" data-stroke-role="material.light" d="${path(halves.over)}" stroke="${colour.over}" stroke-width="${stroke.over}"/>`,
  ...blades(halves.over, 'blade-over', 'material.light', colour.over),
  '  </g>',
].join('\n') + '\n';

if (args.includes('--print')) process.stdout.write(group);
else {
  const file = new URL('../../public/assets/art/fence-depot.svg', import.meta.url);
  const svg = readFileSync(file, 'utf8');
  const start = svg.indexOf('  <g id="pattern-over"'), end = svg.indexOf('  </g>\n', start) + '  </g>\n'.length;
  if (start < 0) throw new Error('fence-depot.svg has no #pattern-over group to replace');
  writeFileSync(file, svg.slice(0, start) + group + svg.slice(end));
  console.log(`wrote #pattern-over: a ${turn}-unit turn ${width} wide, ${at.length * 2} blades a half`);
}
