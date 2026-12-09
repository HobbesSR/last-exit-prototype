// The editor round trip for the slice 2 pilot SVGs (#1698; 29.4.1 "SVG art"; #1695 comment 24390). Inkscape opens
// each pilot asset, makes one scripted edit of the kind an artist makes, and saves it both as Inkscape SVG and as
// plain SVG. The exports are committed under tests/fixtures/art/inkscape/, and tests/svg-art-roundtrip.test.js
// checks that each compiles and that the drawers read the parameters the edit implies, with no Inkscape needed.
//
//   node tools/inkscape-roundtrip.mjs [--inkscape <path to inkscape.com>]
//
// Rerun it when a pilot asset or the edits change, and commit the exports with `manifest.json`, which records the
// Inkscape version and each edit's actions.
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const inkscape = option('inkscape', 'C:\\Program Files\\Inkscape\\bin\\inkscape.com');
const outDir = path.resolve('tests/fixtures/art/inkscape');

/** Each edit: the asset, a name, and the Inkscape actions that make it. The test holds what each should change.
 *  Every catalog asset has at least one edit; the test fails when one has none. */
export const EDITS = [
  { asset: 'charger-pad', edit: 'resave', actions: [] },
  { asset: 'case-closed', edit: 'raise-handle', actions: ['select-by-id:handle', 'transform-translate:0,-1'] },
  { asset: 'case-starred-closed', edit: 'grow-star', actions: ['select-by-id:star', 'transform-scale:1.2'] },
  { asset: 'case-open', edit: 'lower-lid', actions: ['select-by-id:lid', 'transform-translate:0,1'] },
  { asset: 'polygon-plain', edit: 'move-outline-band', actions: ['select-by-id:outline', 'transform-translate:0,1'] },
  { asset: 'wall-building', edit: 'move-wall-face', actions: ['select-by-id:wall-face', 'transform-translate:0,1'] },
  { asset: 'wall-ruin', edit: 'move-ruin-edge', actions: ['select-by-id:ruin-edge', 'transform-translate:0,1'] },
  { asset: 'ground-surface', edit: 'move-fill', actions: ['select-by-id:fill', 'transform-translate:0,1'] },
  { asset: 'ground-curb', edit: 'move-curb', actions: ['select-by-id:curb', 'transform-translate:0,1'] },
  { asset: 'ground-hazard', edit: 'move-warning-edge', actions: ['select-by-id:warning-edge', 'transform-translate:0,1'] },
  { asset: 'ground-void', edit: 'move-coping', actions: ['select-by-id:coping', 'transform-translate:0,1'] },
  { asset: 'fence-plain', edit: 'thicker-rail', actions: ['select-by-id:rail-north', 'transform-scale:1.2'] },
  { asset: 'fence-depot', edit: 'thicker-gauge', actions: ['select-by-id:gauge', 'transform-scale:1.2'] },
  { asset: 'fence-depot', edit: 'move-leaf', actions: ['select-by-id:leaf-w', 'transform-translate:2,0'] },
  { asset: 'fence-depot', edit: 'group-top-rail', actions: ['select-by-id:top-rail-line', 'selection-group'] },
  { asset: 'fence-depot', edit: 'post-to-path', actions: ['select-by-id:post-body', 'object-to-path'] },
];

const version = execFileSync(inkscape, ['--version'], { encoding: 'utf8' }).trim().split('\n')[0];
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const manifest = { inkscape: version, edits: [] };
for (const { asset, edit, actions } of EDITS) {
  const source = path.resolve(`public/assets/art/${asset}.svg`);
  const out = kind => path.join(outDir, `${asset}--${edit}--${kind}.svg`);
  // `export-plain-svg` is a toggle that stays on, so the Inkscape SVG is written first.
  const steps = [...actions, 'select-clear',
    `export-filename:${out('inkscape')}`, 'export-do',
    `export-filename:${out('plain')}`, 'export-plain-svg', 'export-do'];
  execFileSync(inkscape, [`--actions=${steps.join(';')}`, source], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  manifest.edits.push({ asset, edit, actions, files: [path.basename(out('inkscape')), path.basename(out('plain'))] });
}
await writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`${manifest.edits.length} edits, ${manifest.edits.length * 2} exports from ${version} in ${outDir}`);
