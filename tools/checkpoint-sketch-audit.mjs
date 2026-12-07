// Compare a checkpoint experiment with its default on the same authored briefs.
import { isDeepStrictEqual } from 'node:util';
import { generateMacro } from '../map/chain.ts';
import { mapViews } from '../map/macro/src/chain/map.ts';
import { diagnoseRegion } from '../map/micro/diagnose.ts';
import { buildRegion } from '../map/micro/region-types.ts';

const crossing = process.argv.includes('--crossing');
const seeds = ['9', ...Array.from({ length: 16 }, (_, i) => `sweep-${i + 1}`)];
for (const seed of seeds) {
  const { briefs } = mapViews(generateMacro(seed, { mode: 'game', zoneWidth: 12, zoneHeight: 6 }));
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
        neck: count(experiment, 'crossingNeck'), guardPost: count(experiment, 'posts') }
        : { anchor: experiment.manifest.sketchNeckTarget === undefined ? null
          : experiment.manifest.sketchNeckTarget ? 'neck' : 'midpoint' }),
      changed: !isDeepStrictEqual(experiment.elements, baseline.elements),
      barriers: [count(baseline, 'barriers'), count(experiment, 'barriers')],
      post: [post(baseline), post(experiment)],
      crates: [count(baseline, 'infillCrates'), count(experiment, 'infillCrates')],
      errors: diagnoseRegion(experiment),
    };
  });
  console.log(JSON.stringify({ seed, rows }));
  if (rows.some(row => row.errors.length)) process.exitCode = 1;
}
