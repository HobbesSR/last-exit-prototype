// Compare a checkpoint experiment with its default on the same authored briefs.
import { isDeepStrictEqual } from 'node:util';
import { bundledLibrary, generateMacro } from '../map/chain.ts';
import { mapViews } from '../map/macro/src/chain/map.ts';
import { diagnoseRegion } from '../map/micro/diagnose.ts';
import { buildRegion } from '../map/micro/region-types.ts';

const crossing = process.argv.includes('--crossing');
const checkpointEnds = process.argv.includes('--checkpoint-ends');
if (checkpointEnds && !crossing) throw new Error('--checkpoint-ends requires --crossing');
const seedIndex = process.argv.indexOf('--seed');
if (seedIndex !== -1 && (!process.argv[seedIndex + 1] || process.argv[seedIndex + 1].startsWith('--'))) {
  throw new Error('--seed requires a value');
}
const seeds = seedIndex === -1 ? ['9', ...Array.from({ length: 16 }, (_, i) => `sweep-${i + 1}`)] : [process.argv[seedIndex + 1]];
const params = { mode: 'game', zoneWidth: 12, zoneHeight: 6 };
const library = checkpointEnds
  ? (await import('../map/macro/src/chain/checkpoint-ends.ts')).checkpointEndsLibrary(bundledLibrary(params))
  : undefined;

// These are graph candidates from guaranteed portals, not a physical traversal test.
function crossingEvidence(brief, result, regions) {
  const xs = brief.cells.map(cell => cell.x), ys = brief.cells.map(cell => cell.y);
  const bounds = { west: Math.min(...xs), east: Math.max(...xs) + 1, north: Math.min(...ys), south: Math.max(...ys) + 1 };
  const exteriorPortals = { west: 0, east: 0, north: 0, south: 0, other: 0 };
  for (const portal of brief.portals) {
    const side = portal.axis === 'v' && portal.x === bounds.west ? 'west'
      : portal.axis === 'v' && portal.x === bounds.east ? 'east'
        : portal.axis === 'h' && portal.y === bounds.north ? 'north'
          : portal.axis === 'h' && portal.y === bounds.south ? 'south' : 'other';
    exteriorPortals[side]++;
  }
  const rails = result.elements.filter(piece => piece.label.startsWith('checkpoint-crossing-line-'));
  if (rails.length !== 2) return { cut: null, exteriorPortals, approachPieces: [] };
  const axis = rails[0].x === rails[1].x && rails[0].template.w === rails[1].template.w ? 'x' : 'y';
  const size = brief.cellSize;
  const at = (rails[0][axis] + rails[0].template[axis === 'x' ? 'w' : 'h'] / 2) / size;
  const halfWidth = rails[0].template[axis === 'x' ? 'w' : 'h'] / (2 * size);
  const sides = { before: [], after: [], intersecting: [] };
  for (const portal of regions.portals.filter(portal => portal.a === brief.id || portal.b === brief.id)) {
    const start = portal[axis];
    const end = start + (portal.axis === (axis === 'x' ? 'h' : 'v') ? portal.length : 0);
    const side = end < at - halfWidth ? 'before' : start > at + halfWidth ? 'after' : 'intersecting';
    sides[side].push(portal);
  }
  const neighbors = side => [...new Set(sides[side].map(portal => portal.a === brief.id ? portal.b : portal.a))].sort();
  const before = neighbors('before'), after = neighbors('after');
  const shared = before.filter(id => after.includes(id));
  const adjacentPairs = [];
  for (const a of before) for (const b of after) {
    if (a !== b && regions.graph.some(edge => (edge.a === a && edge.b === b) || (edge.a === b && edge.b === a))) {
      adjacentPairs.push([a, b]);
    }
  }
  return {
    cut: { axis, at },
    portalCounts: Object.fromEntries(Object.entries(sides).map(([side, portals]) => [side, portals.length])),
    neighbors: { before, after, shared, adjacentPairs },
    exteriorPortals,
    approachPieces: result.elements.filter(piece => piece.label.startsWith('checkpoint-crossing-approach-')).map(piece => piece.label),
  };
}
for (const seed of seeds) {
  const map = generateMacro(seed, params, library);
  const { briefs, regions } = mapViews(map);
  const rows = briefs.filter(brief => brief.type === 'checkpoint').map(brief => {
    const baseline = buildRegion(brief);
    const parameter = crossing ? 'checkpointCrossing' : 'checkpointSketch';
    const experiment = buildRegion({ ...brief, parameters: { ...brief.parameters, [parameter]: true } });
    const count = (result, key) => result.manifest[key] ?? 0;
    const post = result => {
      const element = result.elements.find(piece => piece.label === 'checkpoint-post-1');
      return element ? [element.x / brief.cellSize, element.y / brief.cellSize] : null;
    };
    return {
      region: brief.id,
      ...(crossing ? { portals: brief.portals.length, gate: count(experiment, 'crossingGate'),
        neck: count(experiment, 'crossingNeck'), guardPost: count(experiment, 'posts'), ...crossingEvidence(brief, experiment, regions) }
        : { anchor: experiment.manifest.sketchNeckTarget === undefined ? null
          : experiment.manifest.sketchNeckTarget ? 'neck' : 'midpoint' }),
      changed: !isDeepStrictEqual(experiment.elements, baseline.elements),
      barriers: [count(baseline, 'barriers'), count(experiment, 'barriers')],
      post: [post(baseline), post(experiment)],
      crates: [count(baseline, 'infillCrates'), count(experiment, 'infillCrates')],
      errors: diagnoseRegion(experiment),
    };
  });
  console.log(JSON.stringify({ seed, ...(crossing ? { checkpointLanes: map.layout.setPieces.filter(piece => piece.setPiece === 'checkpoint-lane') } : {}), rows }));
  if (rows.some(row => row.errors.length)) process.exitCode = 1;
}
