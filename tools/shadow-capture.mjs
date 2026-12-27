// Paired captures for ground-sitting shadows (#1695 slice 1; 29.4 "Reviewing an art change").
// Renders one controlled scene through the real arena renderer twice: with the client files of a reference
// commit and with HEAD's, and writes the gameplay-scale pairs, one contact sheet per palette and `meta.json`.
//
//   node tools/shadow-capture.mjs --ref <commit> [--out test-results/shadow-capture] [--alphas 0.12,0.32] [--variants walls] [--polygon-review] [--run-review]
// --polygon-review selects material, seam and fogged void views and also captures the minimap.
// --run-review selects matched views of the same authored run in both skins.
// --roof-review checks a recessed roof and independently fading annex.
// --window-review compares a bare wall with adjoining roofs and a shared window.
// --map <saved-map.json> --building <id> compares north-window and east/west doorway approaches in a saved production map.
//
// The scene holds what the slice must show: isolated props on dark ground and on a bright sidewalk, a long
// fence, an angled wall piece, a compound with doorways round a courtyard, a building whose declared roof has a
// recess, a loot case beside a crate (a static/dynamic overlap), a ruin wall across the x = 512 tile seam and, for
// #1698's pilots, a charger pad with a close view (`pilot`) of the pad and the case, and #1697's depot fenced lot in
// both run skins (`lots`, with close views of its gate and of its broken stretch and breach).
// Each pair is taken at play and distant zoom, with roofs covered and revealed, after the roof fades settle on a
// stepped clock; each capture's roof alphas are recorded. `--alphas` repeats the candidate at other shadow alphas,
// and `--variants walls` casts building shadows from the walls alone, for comparison with the eaves.
// The working tree's client files must be committed, so both sides of every pair name a commit.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { serveWithBrowser } from '../tests/helpers/browser.js';
import { arena } from '../tests/helpers/arena.js';
import { playerZoom } from '../shared/view.ts';
import { compileAuthoredReference } from '../map/micro/authored-reference.ts';
import { stampBuiltMap } from '../map/micro/adapter.ts';
import { createGenerationContext } from '../shared/map/context.ts';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const ref = option('ref', 'forgejo/main');
const polygonReview = args.includes('--polygon-review');
const runReview = args.includes('--run-review');
const roofReview = args.includes('--roof-review');
const windowReview = args.includes('--window-review');
const mapPath = option('map', null);
const savedMap = mapPath && JSON.parse(await readFile(mapPath, 'utf8'));
const selectedBuilding = savedMap?.buildings.find(b => b.id === option('building', 'building-1408'));
if (savedMap && !selectedBuilding) throw new Error('Choose a building present in --map.');
if ([polygonReview, runReview, roofReview, windowReview, mapPath].filter(Boolean).length > 1) throw new Error('Choose one review mode or a saved map.');
const variants = option('variants', '').split(',').filter(Boolean);
const outDir = path.resolve(option('out', 'test-results/shadow-capture'));
const alphas = option('alphas', '').split(',').filter(Boolean).map(Number);
const palettes = option('palettes', 'signature,prototype').split(',');
await mkdir(outDir, { recursive: true });

const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const refCommit = git('rev-parse', ref), headCommit = git('rev-parse', 'HEAD');
if (git('status', '--porcelain', '--', 'public', 'shared') && !args.includes('--allow-dirty'))
  throw new Error('Commit the client files first, so the captures name the commit they show (or pass --allow-dirty).');
const dirty = git('status', '--porcelain', '--', 'public', 'shared').length > 0;
// The client files that differ between the ref and the working tree; the "before" run serves the ref's copy. Art
// (SVG) and data (JSON) count too: a ref's code reading the working tree's art is neither before nor after.
const SERVED_TYPES = { '.js': 'text/javascript', '.ts': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json' };
const typeOf = file => SERVED_TYPES[file.slice(file.lastIndexOf('.'))];
const changed = git('diff', '--name-status', '--no-renames', refCommit, '--', 'public', 'shared').split('\n')
  .map(line => line.split('\t')).filter(([, file]) => file && typeOf(file));
for (const file of git('ls-files', '--others', '--exclude-standard', '--', 'public', 'shared').split('\n')) {
  if (file && typeOf(file)) changed.push(['A', file]);
}
const refFile = file => execFileSync('git', ['show', `${refCommit}:${file}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
const before = new Map(changed.map(([status, file]) => {
  const url = file.startsWith('public/') ? `/${file.slice('public/'.length)}` : `/${file}`;
  const body = status === 'A' ? null : refFile(file);
  return [url, body !== null && file.endsWith('.ts') ? stripTypeScriptTypes(body, { mode: 'strip' }) : body];
}));

// Source patches for comparison runs, applied to the working tree's served file. A patch that no longer applies fails.
const VARIANTS = {
  // Building shadows from the walls' footprint instead of the eaves (review 1477's comparison).
  walls: { file: 'public/static-drawing.js', from: 'let rects = eaves.get(building.id);', to: 'let rects = [building];' },
  // Badged pickups with `prop`-tier contact halo (#1721 comparison against default no-halo).
  'pickup-shadows': { file: 'public/art-catalog.js', from: "'pickup.badge': { asset: 'pickup-badge', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },",
    to: "'pickup.badge': { asset: 'pickup-badge', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: { tier: 'prop' } }," },
};
const variantFiles = name => {
  const v = VARIANTS[name];
  if (!v) throw new Error(`no variant ${name}`);
  const body = dirty ? readFileSync(v.file, 'utf8') : execFileSync('git', ['show', `HEAD:${v.file}`], { encoding: 'utf8' });
  if (!body.includes(v.from)) throw new Error(`variant ${name} no longer applies to ${v.file}`);
  return new Map([[`/${v.file.slice('public/'.length)}`, body.replace(v.from, v.to)]]);
};

const VIEWPORT = { width: 1200, height: 800 };
const PLAY = playerZoom(VIEWPORT.width, VIEWPORT.height);

function windowMap() {
  const buildings = [
    { id: 'left', x: 940, y: 960, w: 200, h: 160 },
    { id: 'right', x: 1140, y: 960, w: 200, h: 160 },
  ];
  const obstacles = [], decals = [];
  // The first frontage stands alone. The other two meet at a glazed partition.
  for (const [x, buildingId] of [[700, null], [940, 'left'], [1140, 'right']]) {
    const wall = buildingId ? { buildingId } : {};
    for (const [dx, w, kind] of [[0, 60, 'building'], [60, 80, 'window'], [140, 60, 'building']]) {
      obstacles.push({ id: `front-${x + dx}`, ...wall, kind, x: x + dx, y: 960, w, h: 12 });
    }
    decals.push({ marks: 'window', theme: 'plain', side: 'N', x: x + 60, y: 936, w: 80, h: 24 });
    if (buildingId) obstacles.push({ id: `back-${x}`, ...wall, kind: 'building', x, y: 1108, w: 200, h: 12 });
  }
  obstacles.push(
    { id: 'west', buildingId: 'left', kind: 'building', x: 940, y: 972, w: 12, h: 136 },
    { id: 'east', buildingId: 'right', kind: 'building', x: 1328, y: 972, w: 12, h: 136 },
    { id: 'partition', buildingId: 'left', kind: 'window', x: 1128, y: 972, w: 12, h: 136 },
  );
  decals.push({ marks: 'window', theme: 'plain', side: 'E', x: 1140, y: 972, w: 24, h: 136 });
  return arena({ cols: 12, rows: 12, buildings, obstacles, decals }).map;
}

function scene() {
  const obstacles = [], buildings = [];
  // Isolated props: one row on dark ground, one on the bright sidewalk band.
  const props = (y, tag) => {
    obstacles.push({ id: `crate-${tag}`, kind: 'crate', color: 0, x: 100, y: y - 22, w: 44, h: 44 });
    obstacles.push({ id: `rock-${tag}`, kind: 'rock', x: 230, y, r: 22 });
    obstacles.push({ id: `tree-${tag}`, kind: 'tree', x: 330, y, r: 22 });
    obstacles.push({ id: `hedge-${tag}`, kind: 'hedge', x: 400, y: y - 14, w: 52, h: 28 });
    // Across the x = 512 tile seam.
    obstacles.push({ id: `ruin-${tag}`, kind: 'ruin-wall', x: 486, y: y - 12, w: 52, h: 24 });
    obstacles.push({ id: `pipe-${tag}`, kind: 'pipe', x: 580, y: y - 10, w: 52, h: 20 });
  };
  props(170, 'dark');
  props(335, 'bright');
  if (runReview) {
    obstacles.push({ id: 'ruin-seam-return', kind: 'ruin-wall', x: 526, y: 347, w: 12, h: 52 });
    obstacles.push({ id: 'ruin-rubble-square', kind: 'ruin-wall', x: 444, y: 369, w: 30, h: 30 });
  }
  if (polygonReview) obstacles.push({ id: 'polygon-bright', kind: 'building', x: 610, y: 360, points: [{ x: -35, y: 10 }, { x: 25, y: -20 }, { x: 35, y: 2 }, { x: -25, y: 32 }] });
  // A crate beside where the loot case sits, so the static and dynamic shadows overlap.
  obstacles.push({ id: 'crate-overlap', kind: 'crate', color: 1, x: 680, y: 313, w: 44, h: 44 });
  // Touching props (same tier, no stacking) and a prop flush against a ruin wall (cross-tier, no stacking, #1721).
  obstacles.push({ id: 'crate-touch-a', kind: 'crate', color: 0, x: 100, y: 428, w: 44, h: 44 });
  obstacles.push({ id: 'crate-touch-b', kind: 'crate', color: 1, x: 144, y: 428, w: 44, h: 44 });
  obstacles.push({ id: 'wall-against', kind: 'ruin-wall', x: 250, y: 424, w: 100, h: 18 });
  obstacles.push({ id: 'crate-against-wall', kind: 'crate', color: 2, x: 278, y: 442, w: 44, h: 44 });
  // A long fence and an angled wall piece.
  for (let i = 0; i < 10; i++) obstacles.push({ id: `fence-${i}`, kind: 'fence', x: 60 + i * 40, y: 520, w: 40, h: 14 });
  for (let i = 0; i < 4; i++) obstacles.push({ id: `fence-v${i}`, kind: 'fence', x: 46, y: 520 + i * 40, w: 14, h: 40 });
  obstacles.push({ id: 'wall-angled', kind: 'building', x: 560, y: 580, points: [{ x: -60, y: 20 }, { x: 50, y: -40 }, { x: 65, y: -14 }, { x: -45, y: 46 }] });
  // A compound: a north wing and two side wings round a courtyard open to the south, with doorways.
  const wing = (id, x, y, w, h, doors) => {
    buildings.push({ id, x, y, w, h });
    const t = 18;
    const side = (sx, sy, sw, sh, along, gap) => {
      if (!gap) { obstacles.push({ id: `${id}-${sx}-${sy}`, kind: 'building', buildingId: id, x: sx, y: sy, w: sw, h: sh }); return; }
      const [a, b] = gap;
      if (along === 'x') {
        obstacles.push({ id: `${id}-${sx}-${sy}-a`, kind: 'building', buildingId: id, x: sx, y: sy, w: a - sx, h: sh });
        obstacles.push({ id: `${id}-${sx}-${sy}-b`, kind: 'building', buildingId: id, x: b, y: sy, w: sx + sw - b, h: sh });
      } else {
        obstacles.push({ id: `${id}-${sx}-${sy}-a`, kind: 'building', buildingId: id, x: sx, y: sy, w: sw, h: a - sy });
        obstacles.push({ id: `${id}-${sx}-${sy}-b`, kind: 'building', buildingId: id, x: sx, y: b, w: sw, h: sy + sh - b });
      }
    };
    side(x, y, w, t, 'x', doors.n); side(x, y + h - t, w, t, 'x', doors.s);
    side(x, y, t, h, 'y', doors.w); side(x + w - t, y, t, h, 'y', doors.e);
  };
  wing('north', 760, 470, 560, 150, { s: [1010, 1070] });
  wing('west', 760, 620, 160, 260, { e: [720, 780] });
  wing('east', 1160, 620, 160, 260, { w: [720, 780] });
  // A walled building whose declared roof leaves an 80-unit recess open on its south side.
  const decals = [];
  const roofAppearance = roofReview ? {
    roofSign: { color: 'weatheredCoral', backing: 'structuralVoid', stripe: 'dirtyCream', dx: 24, dy: 16, w: 120, h: 24 },
    neglect: {
      fadedPanel: { dx: 150, dy: 65, w: 80, h: 60 },
      roofDrainStain: { dx: 24, dy: 70, w: 48, h: 28 },
      scorchMark: { dx: 265, dy: 60, w: 54, h: 34 },
      impactCrater: { dx: 40, dy: 105, w: 38, h: 28 },
      vegetationEdge: { dx: 12, dy: 142, w: 52, h: 14, along: 'S' },
      floorStain: { dx: 140, dy: 50, w: 54, h: 34 },
    },
  } : undefined;
  wing('depot', 900, 120, 320, 160, { s: [1020, 1100] });
  if (roofAppearance) buildings[buildings.length - 1].appearance = roofAppearance;
  if (roofReview) {
    // Second building with no declared roof exercises fallback building roofs + wear/sign/decals alongside depot-roof.
    wing('shop', 680, 120, 180, 140, { s: [740, 800] });
    buildings[buildings.length - 1].appearance = {
      roofSign: { color: 'mutedAmber', backing: 'structuralVoid', stripe: 'dirtyCream', dx: 18, dy: 14, w: 100, h: 22 },
      neglect: {
        fadedPanel: { dx: 20, dy: 48, w: 60, h: 32 },
        roofDrainStain: { dx: 112, dy: 22, w: 42, h: 24 },
        scorchMark: { dx: 96, dy: 74, w: 46, h: 30 },
        floorStain: { dx: 64, dy: 54, w: 48, h: 28 },
      },
    };
    decals.push(
      { theme: 'hut', marks: 'door', side: 'N', x: 690, y: 98, w: 48, h: 22 },
      { theme: 'depot', marks: 'door', side: 'E', x: 860, y: 150, w: 22, h: 48 },
      { theme: 'compound', marks: 'door', side: 'S', x: 1040, y: 280, w: 48, h: 22 },
      { theme: 'plain', marks: 'window', side: 'W', x: 658, y: 150, w: 22, h: 48 },
      { theme: 'plain', marks: 'door', side: 'S', x: 740, y: 260, w: 44, h: 22 },
    );
  }
  const cells = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) if (!(y >= 2 && x >= 3 && x <= 4)) cells.push({ x, y });
  const roofs = [{ id: 'depot-roof', buildingId: 'depot', groupId: 'depot', bounds: { x: 900, y: 120, w: 320, h: 160 }, origin: { x: 900, y: 120 }, cellSize: 40, cells }];
  if (roofReview) {
    wing('annex', 1220, 220, 160, 100, { s: [1260, 1320] });
    buildings.at(-1).appearance = { roofPaint: 'slateShadow', roofRim: 'weatheredCoral' };
    Object.assign(buildings.find(b => b.id === 'depot').appearance,
      { roofPaint: 'storefrontTeal', roofRim: 'weatheredCoral' });
    // Keep the annex plain to exercise a partial shared side against a declared roof.
  }
  // The charger's ground pad (#1698 Point pilot), beside the loot case.
  const chargers = [{ id: 'charger-1', x: 640, y: 440 }];
  // Gates, doors, traps and sensors (#1699 Point drawer families) on clear ground beside the pilot pad.
  const gates = [
    { id: 'door-closed', kind: 'door', x: 40, y: 740, w: 40, h: 14, open: false, locked: false },
    { id: 'door-open', kind: 'door', x: 110, y: 740, w: 40, h: 14, open: true, locked: false },
    { id: 'door-vert', kind: 'door', x: 165, y: 740, w: 14, h: 40, open: false, locked: false },
    { id: 'gate-closed', x: 220, y: 740, open: false, locked: true },
    { id: 'gate-open', x: 270, y: 740, open: true, locked: false },
    { id: 'gate-unknown', x: 320, y: 740, open: false, locked: true, stale: true, known: false },
  ];
  const sensors = [{ id: 'sensor-1', x: 420, y: 740 }];
  const traps = [
    { id: 'trap-mine', kind: 'mine', x: 50, y: 840, heading: 0 },
    { id: 'trap-spider', kind: 'spider', x: 130, y: 840, homeX: 130, homeY: 840, heading: 0.4 },
    { id: 'trap-turret', kind: 'turret', x: 210, y: 840, heading: -0.5 },
    { id: 'trap-flame', kind: 'flame', x: 290, y: 840, heading: -Math.PI / 2, warning: true, firing: false },
  ];
  // #1697's depot fenced lot twice below the rest, the same geometry in two run skins (#1698 Run pilot): its own
  // `depot` theme on the left, `plain` on the right. Each is stamped from the fixture as a region would be.
  const doc = JSON.parse(readFileSync(new URL('../tests/fixtures/authored-depot-fenced-lot.json', import.meta.url), 'utf8'));
  const { result } = compileAuthoredReference(doc);
  const outlines = [];
  for (const [tag, theme, origin] of [['lot-depot', 'depot', { x: -180, y: 1000 }], ['lot-plain', 'plain', { x: 300, y: 1000 }]]) {
    const context = createGenerationContext(1);
    stampBuiltMap(context, { cellSize: doc.brief.cellSize, regions: [result], pairs: [] }, origin);
    for (const o of context.map.obstacles) obstacles.push({ ...o, id: `${tag}-${o.id}`, ...(o.appearance ? { appearance: { ...o.appearance, theme } } : {}) });
    for (const o of context.map.appearance.outlines) outlines.push({ ...o, id: `${tag}-${o.id}`, theme });
  }
  if (runReview) {
    // Four matching paths show the standalone families at the same scale. Trim is ground decoration.
    for (const [index, runKind, kind] of [[0, 'pipe', 'pipe'], [1, 'hedge', 'hedge'], [2, 'ruin', 'ruin-wall'], [3, 'trim', null]]) {
      const y = 1660 + index * 70;
      outlines.push({ id: `family-${runKind}`, closed: false, points: [{ x: 300, y }, { x: 700, y }], runKind, ...(runKind === 'trim' ? { material: 'dirtySidewalk' } : {}) });
      if (kind) obstacles.push({ id: `family-${runKind}`, kind, x: 300, y: y - 10, w: 400, h: 20 });
    }
  }
  const wear = roofReview ? [
    { id: 'gw-patch', kind: 'patch-repair', bounds: { x: 160, y: 270, w: 44, h: 28 } },
    { id: 'gw-crack', kind: 'pavement-crack', bounds: { x: 220, y: 270, w: 44, h: 28 } },
    { id: 'gw-veg', kind: 'vegetation-patch', bounds: { x: 280, y: 274, w: 42, h: 20 } },
    { id: 'gw-drain', kind: 'drain-stain', bounds: { x: 345, y: 270, w: 48, h: 30 } },
    { id: 'gw-panel', kind: 'faded-panel', bounds: { x: 420, y: 270, w: 48, h: 28 } },
  ] : undefined;
  const scars = roofReview ? [
    { id: 'gs-scorch', kind: 'scorch-group', bounds: { x: 490, y: 268, w: 52, h: 34 } },
    { id: 'gs-crater', kind: 'impact-crater', bounds: { x: 560, y: 268, w: 46, h: 34 } },
  ] : undefined;
  const { map } = arena({ cols: 8, rows: 10, obstacles, buildings, roofs, ...(decals.length ? { decals } : {}), chargers, gates, sensors,
    appearance: { surfaces: [{ bounds: { x: 0, y: 260, w: 760, h: 150 }, material: 'dirtySidewalk' }], outlines,
      ...(wear ? { wear } : {}), ...(scars ? { scars } : {}) } });
  const players = polygonReview
    ? [{ id: 'self', name: 'Witness', role: 'contestant', x: 1040, y: 1000, heading: -1.57, status: 'active', hp: 100, maxHp: 100 }]
    : [
      { id: 'self', name: 'Witness', role: 'contestant', x: 1040, y: 1000, heading: -1.57, status: 'active', hp: 100, maxHp: 100 },
      { id: 'scout', name: 'Scout', role: 'contestant', kit: 'scout', x: 560, y: 790, heading: 0.25, status: 'active', hp: 100, maxHp: 100 },
      { id: 'warden', name: 'Warden', role: 'gladiator', kit: 'warden', x: 645, y: 790, heading: Math.PI - 0.35, status: 'active', hp: 120, maxHp: 120 },
    ];
  if (polygonReview) {
    map.hazards.push({ id: 'hazard-seam', x: 470, y: 205, w: 110, h: 40 });
    // A two-cell interior hole, away from the subjects, exercises both void and its rim.
    for (const row of map.playableArea.rows) if (row.y === 7 || row.y === 8) row.runs = [[0, 5], [7, 8]];
  }
  const bodies = [
    { id: 'body-self', kind: 'actor', actorId: 'self', x: 1040, y: 1000, angle: 0, generation: 1, shape: { kind: 'circle', radius: 12 } },
    { id: 'case', kind: 'prop', x: 752, y: 330, angle: 0.3, generation: 1, shape: { kind: 'box', hx: 22, hy: 13 }, owner: { kind: 'container', variant: 'gun-case', opened: false } },
    ...(polygonReview ? [] : [
      { id: 'body-scout', kind: 'actor', actorId: 'scout', x: 560, y: 790, angle: 0, generation: 1, shape: { kind: 'circle', radius: 12 } },
      { id: 'body-warden', kind: 'actor', actorId: 'warden', x: 645, y: 790, angle: 0, generation: 1, shape: { kind: 'circle', radius: 18 } },
      // Loose circle and box physics props (#1699).
      { id: 'prop-barrel', kind: 'prop', x: 475, y: 790, angle: 0, generation: 1, shape: { kind: 'circle', radius: 16 } },
      { id: 'prop-crate', kind: 'prop', x: 515, y: 740, angle: 0.2, generation: 1, shape: { kind: 'box', hx: 20, hy: 12 } },
    ]),
  ];
  // Ground pickups across weapon tiers, ammo families, cell charges, heals and tools (#1699).
  const items = polygonReview ? [] : [
    { id: 'i-pistol', kind: 'weapon', weaponType: 'pistol', quality: 1, x: 420, y: 865 },
    { id: 'i-rifle', kind: 'weapon', weaponType: 'rifle', quality: 3, x: 455, y: 865 },
    { id: 'i-shotgun', kind: 'weapon', weaponType: 'shotgun', quality: 4, x: 490, y: 865 },
    { id: 'i-smg', kind: 'weapon', weaponType: 'smg', quality: 5, x: 525, y: 865 },
    { id: 'i-ap', kind: 'ammo', family: 'pistol', x: 560, y: 865 },
    { id: 'i-aa', kind: 'ammo', family: 'automatic', x: 595, y: 865 },
    { id: 'i-as', kind: 'ammo', family: 'shotgun', x: 630, y: 865 },
    { id: 'i-cell', kind: 'cell', capacity: 3, charge: 2, x: 665, y: 865 },
    { id: 'i-med', kind: 'med', x: 420, y: 905 },
    { id: 'i-band', kind: 'bandage', x: 455, y: 905 },
    { id: 'i-shield', kind: 'tool', tool: 'shield-projector', x: 490, y: 905 },
    { id: 'i-stun', kind: 'tool', tool: 'stun-pulse', x: 525, y: 905 },
    { id: 'i-hook', kind: 'tool', tool: 'grappling-hook', count: 2, x: 560, y: 905 },
    { id: 'i-star', kind: 'tool', tool: 'throwing-star', count: 3, x: 595, y: 905 },
  ];
  return { map, state: { tick: 1, players, gates: map.gates.map(g => ({ ...g })), items, traps, projectiles: [], effects: [], bodies, tethers: [], hookFlights: [] } };
}

// The matched lot cameras differ only by the stamp offset.
const RUN_VIEWS = [
  { id: 'run-depot', camera: { x: 300, y: 1360, zoom: PLAY } },
  { id: 'run-plain', camera: { x: 780, y: 1360, zoom: PLAY } },
  { id: 'run-depot-corner', camera: { x: 420, y: 1240, zoom: PLAY * 2 } },
  { id: 'run-plain-corner', camera: { x: 900, y: 1240, zoom: PLAY * 2 } },
  { id: 'run-depot-gate', camera: { x: 340, y: 1520, zoom: PLAY * 2 } },
  { id: 'run-plain-gate', camera: { x: 820, y: 1520, zoom: PLAY * 2 } },
  { id: 'run-depot-broken', camera: { x: 300, y: 1200, zoom: PLAY * 2 } },
  { id: 'run-plain-broken', camera: { x: 780, y: 1200, zoom: PLAY * 2 } },
  { id: 'run-families', camera: { x: 500, y: 1765, zoom: PLAY * 2 } },
  { id: 'run-unclaimed-ruin', camera: { x: 500, y: 380, zoom: PLAY * 2 } },
];
const ROOF_VIEWS = [
  { id: 'roof-covered', camera: { x: 950, y: 200, zoom: PLAY }, fog: true, player: { x: 1040, y: 1000 }, wear: true },
  { id: 'roof-midfade', camera: { x: 950, y: 200, zoom: PLAY }, fog: true, player: { x: 960, y: 180 }, midFade: 'roof:depot', wear: true },
  { id: 'roof-midfade-restyle', camera: { x: 950, y: 200, zoom: PLAY }, fog: true, player: { x: 960, y: 180 }, midFade: 'keep', restyle: true, wear: true },
  { id: 'roof-revealed', camera: { x: 950, y: 200, zoom: PLAY }, fog: false, player: { x: 1040, y: 1000 }, wear: true },
  { id: 'roof-reduced', camera: { x: 950, y: 200, zoom: 0.5 }, fog: true, player: { x: 1040, y: 1000 }, wear: true },
  { id: 'roof-wear-off', camera: { x: 950, y: 200, zoom: PLAY }, fog: true, player: { x: 1040, y: 1000 }, wear: false },
  { id: 'wear-on', camera: { x: 420, y: 240, zoom: PLAY }, fog: false, player: { x: 1040, y: 1000 }, wear: true },
  { id: 'wear-off', camera: { x: 420, y: 240, zoom: PLAY }, fog: false, player: { x: 1040, y: 1000 }, wear: false },
];
const VIEWS = windowReview ? [
  { id: 'frontage', camera: { x: 1020, y: 1000, zoom: 1.12 }, fog: true, player: { x: 1040, y: 850 } },
  { id: 'frontage-reveal', camera: { x: 1020, y: 1000, zoom: 1.12 }, fog: true, player: { x: 1040, y: 948 } },
  { id: 'frontage-reduced', camera: { x: 1020, y: 1000, zoom: 0.5 }, fog: true, player: { x: 1040, y: 850 } },
] : savedMap ? (() => {
  const b = selectedBuilding, x = b.x + b.w / 2, y = b.y + b.h / 2;
  const windows = savedMap.decals.filter(d => d.marks === 'window' && d.side === 'N' && d.x >= b.x && d.x < b.x + b.w && d.y + d.h === b.y);
  const windowX = windows.length ? windows[0].x + windows[0].w / 2 : x;
  const camera = { x, y, zoom: 1.12 };
  const midFade = `roof:${savedMap.roofs.find(r => r.buildingId === b.id)?.id ?? b.id}`;
  return [
    { id: 'generated-covered', camera, fog: true, player: { x: windowX, y: b.y - 100 } },
    { id: 'generated-window-midfade', camera, fog: true, player: { x: windowX, y: b.y - 12 }, midFade },
    { id: 'generated-window-revealed', camera, fog: true, player: { x: windowX, y: b.y - 12 } },
    { id: 'generated-east-covered', camera, fog: true, player: { x: b.x + b.w + 100, y } },
    { id: 'generated-east-midfade', camera, fog: true, player: { x: b.x + b.w + 12, y }, midFade },
    { id: 'generated-east-revealed', camera, fog: true, player: { x: b.x + b.w + 12, y } },
    { id: 'generated-west-covered', camera, fog: true, player: { x: b.x - 100, y } },
    { id: 'generated-west-midfade', camera, fog: true, player: { x: b.x - 12, y }, midFade },
    { id: 'generated-west-revealed', camera, fog: true, player: { x: b.x - 12, y } },
    { id: 'generated-distant', camera: { x, y, zoom: 0.5 }, fog: true, player: { x: windowX, y: b.y - 100 } },
  ];
})() : roofReview ? ROOF_VIEWS : runReview ? RUN_VIEWS : polygonReview ? [
  { id: 'materials-play', camera: { x: 460, y: 270, zoom: PLAY } },
  { id: 'materials-distant', camera: { x: 460, y: 270, zoom: 0.62 } },
  { id: 'floors-play', camera: { x: 1040, y: 700, zoom: PLAY } },
  { id: 'floors-distant', camera: { x: 1040, y: 700, zoom: 0.62 } },
  { id: 'outer-void-play', camera: { x: 40, y: 280, zoom: PLAY }, fog: true },
  { id: 'outer-void-distant', camera: { x: 40, y: 280, zoom: 0.62 }, fog: true },
  { id: 'interior-void-play', camera: { x: 1152, y: 1536, zoom: PLAY }, fog: true },
  { id: 'interior-void-distant', camera: { x: 1152, y: 1536, zoom: 0.62 }, fog: true },
] : [
  { id: 'props', camera: { x: 380, y: 280, zoom: PLAY } },
  { id: 'fence', camera: { x: 380, y: 560, zoom: PLAY } },
  { id: 'compound-covered', camera: { x: 1040, y: 700, zoom: PLAY }, fog: true },
  { id: 'compound-revealed', camera: { x: 1040, y: 700, zoom: PLAY } },
  { id: 'declared-covered', camera: { x: 1060, y: 240, zoom: PLAY }, fog: true },
  { id: 'declared-revealed', camera: { x: 1060, y: 240, zoom: PLAY } },
  { id: 'pilot', camera: { x: 690, y: 400, zoom: PLAY * 2 } },
  { id: 'dynamic-families', camera: { x: 220, y: 790, zoom: PLAY * 1.5 } },
  { id: 'actors-props-pickups', camera: { x: 550, y: 825, zoom: PLAY * 1.5 } },
  { id: 'pickups-low-lod', camera: { x: 550, y: 840, zoom: 0.18 } },
  { id: 'lots', camera: { x: 540, y: 1360, zoom: PLAY } },
  { id: 'lot-gate', camera: { x: 300, y: 1500, zoom: PLAY * 2 } },
  { id: 'lot-broken', camera: { x: 400, y: 1300, zoom: PLAY * 2 } },
  { id: 'distant', camera: { x: 768, y: 576, zoom: 0.62 } },
];

const { browser, base, close } = await serveWithBrowser({ profileSummary: false, edge: false });
const shots = [], pageErrors = [];
try {
  const data = scene();
  if (windowReview) {
    data.map = windowMap();
    data.state.gates = [];
    data.state.items = [];
    data.state.traps = [];
    data.state.players = data.state.players.slice(0, 1);
    data.state.bodies = data.state.bodies.slice(0, 1);
  }
  if (savedMap) { data.map = savedMap; data.state.gates = savedMap.gates; }
  const runs = [{ label: 'before', files: before }, { label: 'after', files: null },
    ...alphas.map(a => ({ label: `after-a${a}`, files: null, alpha: a })), ...variants.map(v => ({ label: `after-${v}`, files: variantFiles(v) }))];
  for (const run of runs) {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    page.on('pageerror', e => pageErrors.push(`${run.label}: ${e.message}`));
    if (run.files) await page.route(url => run.files.has(new URL(url).pathname), route => {
      const pathname = new URL(route.request().url()).pathname;
      const body = run.files.get(pathname);
      return body === null ? route.fulfill({ status: 404 }) : route.fulfill({ contentType: typeOf(pathname), body });
    });
    await page.route('**/shadow-capture-fixture', route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><html><body style="margin:0;background:#000"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body></html>' }));
    await page.goto(`${base}/shadow-capture-fixture`);
    await page.evaluate(async ({ data, viewport, alpha }) => {
      const { makeArenaScene } = await import('/arena-scene.js');
      if (alpha !== undefined) {
        const { THEMES } = await import('/palette.js');
        for (const theme of Object.values(THEMES)) {
          if (theme.groundShadowTiers) {
            theme.groundShadowTiers = Object.fromEntries(Object.entries(theme.groundShadowTiers).map(([k, v]) => [k, { ...v, alpha }]));
          } else theme.groundShadowAlpha = alpha;
        }
      }
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const f = window.capture = { ...data, palette: 'signature', wear: true, fog: false, camera: { x: 0, y: 0, zoom: 1 }, scene: null };
      const self = () => f.state.players[0];
      f.game = new Phaser.Game({ type: Phaser.WEBGL, ...viewport, audio: { noAudio: true }, render: { preserveDrawingBuffer: true },
        scene: makeArenaScene({ sight: await initCoreSight(), map: () => f.map, state: () => f.state, self, playerId: () => 'self',
          palette: () => f.palette, directed: () => true, follow: self, replay: () => false, onFrame() {}, onReady(s) { f.scene = s; },
          onFire() {}, frameAlpha: () => 0, aim: () => -1.57,
          director: { frame: () => f.camera, step() {}, fog: () => f.fog, followId: () => 'self', viewer: () => f.fog ? self() : null,
            setFollow() {}, pan() {}, zoomAt() {} } }) });
    }, { data, viewport: VIEWPORT, alpha: run.alpha });
    await page.waitForFunction(() => window.capture?.scene?.ready);
    for (const palette of palettes) {
      let lastMidFadeAlpha = null;
      for (const view of VIEWS) {
      const result = await page.evaluate(async ({ palette, view, roofReview }) => {
        const f = window.capture, s = f.scene;
        const diag = await import('/diagnostics.js').catch(() => null);
        f.origSceneUpdate ??= s.sys.sceneUpdate;
        f.origUpdate ??= s.update.bind(s);
        // Pause Phaser's cached sceneUpdate callback so RAF never steps fadeCovers behind our back.
        s.sys.sceneUpdate = () => {};
        // Count completed overhead texture builds and group changes over each controlled view.
        // Install on the instance so the reference and working-tree implementations are measured alike.
        if (roofReview && !f.roofCost) {
          f.roofCost = { current: null };
          const cache = s.tileCache;
          const rasterise = cache.rasterise;
          cache.rasterise = function (tile, ...args) {
            const result = rasterise.call(this, tile, ...args);
            if (tile.group !== null && !tile.empty && f.roofCost.current) {
              const counts = f.roofCost.current.rasterisations;
              counts[tile.group] = (counts[tile.group] ?? 0) + 1;
            }
            return result;
          };
        }
        if (roofReview) f.roofCost.current = { rasterisations: {}, groupChanges: {} };
        const groupStates = () => new Map([...s.tileCache.groups].map(([id, g]) => [id, { alpha: g.alpha, visible: g.visible }]));
        const countGroupChanges = before => {
          if (!roofReview) return;
          for (const [id, after] of groupStates()) {
            const prior = before.get(id);
            if (!prior || (prior.alpha === after.alpha && prior.visible === after.visible)) continue;
            const change = f.roofCost.current.groupChanges[id] ??= { alpha: 0, visibility: 0 };
            if (prior.alpha !== after.alpha) change.alpha++;
            if (prior.visible !== after.visible) change.visibility++;
          }
        };
        const roofAlphas = () => [...s.tileCache.groups].filter(([id]) => id.startsWith('roof:')).map(([id, g]) => [id, g.alpha, g.visible]);
        const targetPalette = view.restyle ? (palette === 'signature' ? 'prototype' : 'signature') : palette;
        const targetWear = view.wear ?? true;
        const preRestyleGroups = roofReview ? groupStates() : null;
        const preRestyle = Object.fromEntries(roofAlphas().map(([id, alpha]) => [id, alpha]));
        if (f.palette !== targetPalette || f.wear !== targetWear) {
          f.palette = targetPalette; f.wear = targetWear;
          s.setArtOptions({ palette: targetPalette, lighting: true, wear: targetWear });
        }
        countGroupChanges(preRestyleGroups);
        const postRestyle = Object.fromEntries(roofAlphas().map(([id, alpha]) => [id, alpha]));
        if (view.midFade === 'keep') {
          for (const [id, pre] of Object.entries(preRestyle)) {
            const post = postRestyle[id];
            if (Math.abs((post ?? -1) - pre) > 1e-9) {
              throw new Error(`${view.id} ${palette}: setArtOptions changed ${id} alpha from ${pre} to ${post}`);
            }
          }
        }
        if (view.player) {
          f.state.players[0].x = view.player.x; f.state.players[0].y = view.player.y;
          const body = f.state.bodies.find(b => b.id === 'body-self');
          if (body) { body.x = view.player.x; body.y = view.player.y; }
        }
        f.camera = view.camera; f.fog = !!view.fog;
        s.cutTo?.();
        // Roof fades ease on the frame's elapsed time, so step a clock rather than the real one (review 1477).
        const realNow = performance.now.bind(performance);
        f.clock = Math.max(f.clock ?? 0, realNow());
        diag?.forgetTiming?.();
        const step = delta => {
          f.clock += delta; performance.now = () => f.clock;
          const before = roofReview ? groupStates() : null;
          try { if (delta === 0) diag?.forgetTiming?.(); f.origUpdate(600, delta); countGroupChanges(before); } finally { performance.now = realNow; }
        };
        if (view.midFade === 'keep') {
          step(0);
        } else if (typeof view.midFade === 'string') {
          for (let i = 0; i < 80; i++) {
            step(8);
            const entry = roofAlphas().find(([id]) => id.startsWith(view.midFade));
            if (entry && entry[1] >= 0.4 && entry[1] <= 0.6) break;
          }
        } else {
          let prior = '';
          for (let i = 0; i < 200; i++) {
            step(50);
            const now = JSON.stringify(roofAlphas());
            if (i >= 10 && now === prior && roofAlphas().every(([, a]) => a === 0 || a === 1)) break;
            prior = now;
          }
        }
        for (let guard = 0; guard < 60; guard++) {
          step(view.midFade ? 0 : 16);
          // A view held part way through a roof fade stops the clock, but its new tiles still have to fade in.
          if (view.midFade) s.tileCache.update(s.cameras.main, 16);
          if (s.tileCache.settled !== false && [...s.tileCache.tiles.values()].every(t => t.empty || t.resolution > 0)) break;
        }
        let settled = null;
        if (roofReview && !view.midFade) {
          const measured = f.roofCost.current;
          f.roofCost.current = { rasterisations: {}, groupChanges: {} };
          for (let i = 0; i < 10; i++) step(16);
          settled = f.roofCost.current;
          f.roofCost.current = measured;
        }
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const roofs = Object.fromEntries(roofAlphas().map(([id, alpha, visible]) => [id, { alpha, visible }]));
        const cost = roofReview ? { ...f.roofCost.current, settled } : null;
        if (roofReview) f.roofCost.current = null;
        return { roofs, cost };
      }, { palette, view, roofReview });
      const { roofs, cost } = result;
      if (!view.midFade && Object.values(roofs).some(r => r.alpha !== 0 && r.alpha !== 1)) throw new Error(`${view.id} ${palette} ${run.label}: roofs did not settle ${JSON.stringify(roofs)}`);
      if (view.midFade) {
        const depot = Object.entries(roofs).find(([id]) => id.startsWith(typeof view.midFade === 'string' && view.midFade !== 'keep' ? view.midFade : 'roof:depot'))?.[1];
        if (!depot || !(depot.alpha > 0.1 && depot.alpha < 0.9)) throw new Error(`${view.id} ${palette} ${run.label}: roof:depot did not hold mid-fade ${JSON.stringify(roofs)}`);
        if (view.midFade === 'keep' && lastMidFadeAlpha !== null && Math.abs(depot.alpha - lastMidFadeAlpha) > 1e-6) {
          throw new Error(`${view.id} ${palette} ${run.label}: roof:depot alpha drifted across restyle (${lastMidFadeAlpha} -> ${depot.alpha})`);
        }
        if (view.midFade !== 'keep') lastMidFadeAlpha = depot.alpha;
      }
      const file = `${view.id}-${palette}-${run.label}.png`;
      await page.screenshot({ path: path.join(outDir, file) });
      shots.push({ view: view.id, palette, run: run.label, file, roofs, cost });
    }
    }
    if (polygonReview) {
      const html = (await readFile('public/index.html', 'utf8')).replace('<script type="module" src="/client.js"></script>', '');
      await page.route('**/minimap-capture-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
      await page.goto(`${base}/minimap-capture-fixture`);
      await page.evaluate(async data => {
        const { createHUDController } = await import('/hud-controller.js');
        const hud = createHUDController({});
        hud.drawMinimap({ arenaMap: data.map, state: data.state, playerId: 'self', visibility: { directed: true } });
      }, data);
      await page.locator('#minimap').screenshot({ path: path.join(outDir, `minimap-${run.label}.png`) });
    }
    await page.close();
  }
  // One contact sheet per palette: a row per view, a column per run, each capture at half size.
  const columns = [...new Set(shots.map(s => s.run))];
  const sheet = await browser.newPage({ viewport: { width: columns.length * 600 + 140, height: 400 }, deviceScaleFactor: 1 });
  if (!savedMap && !windowReview && !polygonReview && !runReview && !roofReview) {
    for (const palette of palettes) for (const run of columns) {
      const srcPath = path.join(outDir, `pickups-low-lod-${palette}-${run}.png`);
      const dataUrl = `data:image/png;base64,${(await readFile(srcPath)).toString('base64')}`;
      const pngBase64 = await sheet.evaluate(async url => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 560; canvas.height = 360;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 565, 388, 70, 45, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png').split(',')[1];
      }, dataUrl);
      await writeFile(path.join(outDir, `pickups-low-lod-closeup-${palette}-${run}.png`), Buffer.from(pngBase64, 'base64'));
    }
  }
  for (const palette of palettes) {
    const cells = await Promise.all(VIEWS.map(async view => `<tr><th>${view.id}</th>${(await Promise.all(columns.map(async run =>
      `<td><img width="600" src="data:image/png;base64,${(await readFile(path.join(outDir, `${view.id}-${palette}-${run}.png`))).toString('base64')}"><div>${run}</div></td>`))).join('')}</tr>`));
    await sheet.setContent(`<body style="margin:0;font:13px sans-serif;background:#fff"><p style="margin:4px">${palette}: before ${ref} (${refCommit}), after ${headCommit}${dirty ? ' + working tree' : ''}</p><table>${cells.join('')}</table></body>`);
    await sheet.screenshot({ path: path.join(outDir, `sheet-${palette}.png`), fullPage: true });
  }
} finally {
  await close();
}

const meta = { ref, refCommit, headCommit, dirtyWorkingTree: dirty,
  servedFromRef: [...before].filter(([, body]) => body !== null).map(([file]) => file), viewport: VIEWPORT, deviceScaleFactor: 1,
  mapPath, building: selectedBuilding?.id, playZoom: PLAY, polygonReview, runReview, roofReview, windowReview, views: VIEWS, palettes, lighting: true, wear: true, alphas, variants,
  minimaps: polygonReview ? runsForMeta() : [], roofs: Object.fromEntries(shots.map(s => [s.file, s.roofs])) };
if (roofReview) meta.roofCost = Object.fromEntries(shots.map(s => [s.file, s.cost]));
function runsForMeta() { return [...new Set(shots.map(s => s.run))].map(run => `minimap-${run}.png`); }
await writeFile(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2));
const runs = [...new Set(shots.map(s => s.run))];
const rows = palettes.flatMap(palette => VIEWS.map(view => `<tr><th>${view.id}<br>${palette}</th>${runs.map(run =>
  `<td><img src="${view.id}-${palette}-${run}.png" width="600"><br>${run}</td>`).join('')}</tr>`)).join('\n');
await writeFile(path.join(outDir, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Shadow captures</title>
<p>Before: ${ref} (${refCommit}). After: ${headCommit}${dirty ? ' + working tree' : ''}. Viewport ${VIEWPORT.width}×${VIEWPORT.height} @1x, lighting and wear on.</p>
<table>${rows}</table>${polygonReview ? `<h2>Minimap</h2>${runs.map(run => `<div>${run}<br><img src="minimap-${run}.png"></div>`).join('')}` : ''}`);
console.log(`${shots.length} captures in ${outDir}`);
if (pageErrors.length) { console.error(pageErrors.join(' | ')); process.exitCode = 1; }
