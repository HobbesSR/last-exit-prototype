// The editor round trip for the slice 2 pilot SVGs (#1698; 29.4.1 "SVG art"; #1695 comment 24390). Inkscape opens
// each pilot asset, makes one scripted edit of the kind an artist makes, and saves it both as Inkscape SVG and as
// plain SVG. The exports are committed under tests/fixtures/art/inkscape/, and tests/svg-art-roundtrip.test.js
// checks that each compiles and that the drawers read the parameters the edit implies, with no Inkscape needed.
//
//   node tools/inkscape-roundtrip.mjs [--inkscape <path to inkscape.com>] [--only <asset>[,<asset>…]]
//
// Rerun it when a pilot asset or the edits change, and commit the exports with `manifest.json`, which records the
// Inkscape version and each edit's actions. `--only` exports just those assets and keeps the rest, for the same Inkscape version.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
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
  { asset: 'gate-door-closed', edit: 'move-handle', actions: ['select-by-id:handle', 'transform-translate:-2,0'] },
  { asset: 'gate-door-open', edit: 'scale-leaf', actions: ['select-by-id:leaf', 'transform-scale:1.1'] },
  { asset: 'gate-exit-closed', edit: 'resave', actions: [] },
  { asset: 'gate-exit-unknown', edit: 'move-badge', actions: ['select-by-id:badge-dot', 'transform-translate:0,1'] },
  { asset: 'gate-exit-open', edit: 'resave', actions: [] },
  { asset: 'trap-mine', edit: 'grow-core', actions: ['select-by-id:core', 'transform-scale:1.25'] },
  { asset: 'trap-spider', edit: 'move-eye', actions: ['select-by-id:eye', 'transform-translate:1,0'] },
  { asset: 'trap-hatch', edit: 'resave', actions: [] },
  { asset: 'trap-turret-base', edit: 'resave', actions: [] },
  { asset: 'trap-turret-barrel', edit: 'move-shine', actions: ['select-by-id:shine', 'transform-translate:1,0'] },
  { asset: 'trap-flame-base', edit: 'resave', actions: [] },
  { asset: 'trap-flame-nozzle', edit: 'resave', actions: [] },
  { asset: 'concrete-barrier', edit: 'resave', actions: [] },
  { asset: 'sensor-node', edit: 'grow-core', actions: ['select-by-id:core', 'transform-scale:1.25'] },
  { asset: 'prop-circle-fill', edit: 'resave', actions: [] },
  { asset: 'prop-circle-rim', edit: 'resave', actions: [] },
  { asset: 'prop-box-fill', edit: 'resave', actions: [] },
  { asset: 'prop-box-rim', edit: 'resave', actions: [] },
  { asset: 'pickup-badge', edit: 'resave', actions: [] },
  { asset: 'pickup-pistol', edit: 'resave', actions: [] },
  { asset: 'pickup-rifle', edit: 'resave', actions: [] },
  { asset: 'pickup-shotgun', edit: 'resave', actions: [] },
  { asset: 'pickup-smg', edit: 'resave', actions: [] },
  { asset: 'pickup-ammo-pistol', edit: 'resave', actions: [] },
  { asset: 'pickup-ammo-automatic', edit: 'resave', actions: [] },
  { asset: 'pickup-ammo-shotgun', edit: 'resave', actions: [] },
  { asset: 'pickup-cell', edit: 'resave', actions: [] },
  { asset: 'pickup-medkit', edit: 'resave', actions: [] },
  { asset: 'pickup-bandage', edit: 'resave', actions: [] },
  { asset: 'pickup-shield-projector', edit: 'resave', actions: [] },
  { asset: 'pickup-stun-pulse', edit: 'resave', actions: [] },
  { asset: 'pickup-dash', edit: 'resave', actions: [] },
  { asset: 'pickup-explosive-grenade', edit: 'resave', actions: [] },
  { asset: 'pickup-flashbang', edit: 'resave', actions: [] },
  { asset: 'pickup-concussion-grenade', edit: 'resave', actions: [] },
  { asset: 'pickup-throwing-star', edit: 'resave', actions: [] },
  { asset: 'pickup-grappling-hook', edit: 'resave', actions: [] },
  { asset: 'pickup-access', edit: 'move-blade', actions: ['select-by-id:blade', 'transform-translate:1,1'] },
  { asset: 'pickup-unknown', edit: 'grow-triangle', actions: ['select-by-id:triangle', 'transform-scale:1.1'] },
  { asset: 'run-pipe', edit: 'thicker-gauge', actions: ['select-by-id:gauge', 'transform-scale:1.2'] },
  { asset: 'run-hedge', edit: 'thicker-gauge', actions: ['select-by-id:gauge', 'transform-scale:1.2'] },
  { asset: 'run-ruin', edit: 'thicker-gauge', actions: ['select-by-id:gauge', 'transform-scale:1.2'] },
  { asset: 'run-trim', edit: 'thicker-gauge', actions: ['select-by-id:gauge', 'transform-scale:1.2'] },
  { asset: 'roof', edit: 'move-eave', actions: ['select-by-id:eave', 'transform-translate:0,1'] },
  { asset: 'roof-vent', edit: 'move-louvers', actions: ['select-by-id:louvers', 'transform-translate:0,1'] },
  { asset: 'roof-sign', edit: 'move-stripe', actions: ['select-by-id:stripe', 'transform-translate:0,-1'] },
  { asset: 'derelict-car', edit: 'resave', actions: [] },
  { asset: 'car-hatchback', edit: 'resave', actions: [] },
  { asset: 'car-sedan', edit: 'resave', actions: [] },
  { asset: 'car-pickup', edit: 'resave', actions: [] },
  { asset: 'car-van', edit: 'resave', actions: [] },
  { asset: 'car-open-hatchback', edit: 'resave', actions: [] },
  { asset: 'car-open-sedan', edit: 'resave', actions: [] },
  { asset: 'car-open-pickup', edit: 'resave', actions: [] },
  { asset: 'car-open-van', edit: 'resave', actions: [] },
  { asset: 'bed-made', edit: 'resave', actions: [] },
  { asset: 'bed-slept', edit: 'resave', actions: [] },
  { asset: 'bed-stripped', edit: 'resave', actions: [] },
  { asset: 'lockers-shut', edit: 'resave', actions: [] },
  { asset: 'lockers-open', edit: 'resave', actions: [] },
  { asset: 'lockers-dented', edit: 'resave', actions: [] },
  { asset: 'desk-computer', edit: 'resave', actions: [] },
  { asset: 'desk-paperwork', edit: 'resave', actions: [] },
  { asset: 'desk-ransacked', edit: 'resave', actions: [] },
  { asset: 'table-bare', edit: 'resave', actions: [] },
  { asset: 'table-meal', edit: 'resave', actions: [] },
  { asset: 'table-cards', edit: 'resave', actions: [] },
  { asset: 'shelves-boxes', edit: 'resave', actions: [] },
  { asset: 'shelves-tins', edit: 'resave', actions: [] },
  { asset: 'shelves-sparse', edit: 'resave', actions: [] },
  { asset: 'crane-tracks', edit: 'resave', actions: [] },
  { asset: 'crane-boom', edit: 'resave', actions: [] },
  { asset: 'tree-canopy', edit: 'grow-mid', actions: ['select-by-id:mid', 'transform-scale:1.1'] },
  { asset: 'mark-impact-crater', edit: 'grow-core', actions: ['select-by-id:core', 'transform-scale:1.2'] },
  { asset: 'mark-patch-repair', edit: 'resave', actions: [] },
  { asset: 'mark-pavement-crack', edit: 'resave', actions: [] },
  { asset: 'mark-vegetation-patch', edit: 'resave', actions: [] },
  { asset: 'mark-drain-stain', edit: 'resave', actions: [] },
  { asset: 'mark-floor-stain', edit: 'resave', actions: [] },
  { asset: 'mark-faded-panel', edit: 'resave', actions: [] },
  { asset: 'mark-scorch-group', edit: 'resave', actions: [] },
  { asset: 'decal-window', edit: 'resave', actions: [] },
  { asset: 'decal-window-broken', edit: 'resave', actions: [] },
  { asset: 'awning', edit: 'thicker-gauge', actions: ['select-by-id:gauge', 'transform-scale:1.2'] },
  { asset: 'decal-door-hut', edit: 'resave', actions: [] },
  { asset: 'freight-hinge', edit: 'resave', actions: [] },
  { asset: 'masonry-break', edit: 'grow-chunk', actions: ['select-by-id:chunk-1', 'transform-scale:1.2'] },
  { asset: 'rubble-skins', edit: 'grow-plank', actions: ['select-by-id:waste-big-1', 'transform-scale:1.2'] },
  { asset: 'roof-torn', edit: 'move-eave', actions: ['select-by-id:eave-1', 'transform-translate:0,2'] },
  { asset: 'decal-door-freight', edit: 'resave', actions: [] },
  { asset: 'decal-door-depot', edit: 'resave', actions: [] },
  { asset: 'decal-door-compound', edit: 'resave', actions: [] },
  { asset: 'decal-door-plain', edit: 'resave', actions: [] },
];

const version = execFileSync(inkscape, ['--version'], { encoding: 'utf8' }).trim().split('\n')[0];
const only = option('only', null)?.split(','), kept = only && JSON.parse(await readFile(path.join(outDir, 'manifest.json'), 'utf8'));
if (kept && kept.inkscape !== version) throw new Error(`the exports are from ${kept.inkscape}, not ${version}: run it without --only`);
for (const id of only ?? []) if (!EDITS.some(e => e.asset === id)) throw new Error(`no edit for ${id}`);
if (!only) await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const manifest = { inkscape: version, edits: [] };
for (const { asset, edit, actions } of EDITS) {
  const before = only && !only.includes(asset) && kept.edits.find(e => e.asset === asset && e.edit === edit);
  if (before) { manifest.edits.push(before); continue; }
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
