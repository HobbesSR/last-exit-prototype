// Same briefs, region types and portal check as the browser micro lab; batches and map regions
// through the region builder loop's core, as MCP region_build (#1674).
import { readFile, writeFile } from 'node:fs/promises';
import { buildRegion } from '../map/micro/region-types.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { picture, picturePng, pictureSvg } from '../map/tools/picture.ts';
import { portalErrors, regionBuild } from '../map/tools/region-build.ts';
import { mapLabState } from '../map/tools/lab-state.ts';
import { labLink } from '../map/tools/dev-origin.mts';
import { options } from './options.mjs';

const args = options(process.argv.slice(2), ['type', 'seed', 'shape', 'width', 'height', 'brief', 'state', 'parameters', 'validate', 'out', 'batch', 'png', 'svg'], argument => `Unknown option ${argument}. Use --type=depot --seed=42 --shape=rectangle --width=24 --height=18 --out=region.json, --png=region.png, --svg=region.svg, --brief=brief.json, --state=map-lab-state.json (a Map Lab state with a region), --parameters='{"checkpointSketch":true}', --batch=20, or --validate=region.json.`);
if ((args.has('png') || args.has('svg')) && args.has('validate')) throw new Error('--png and --svg draw a built region, not a validation.');
if (args.has('svg') && (args.has('batch') || args.has('state') || args.has('parameters')))
  throw new Error('--svg draws one built example or brief; with --batch, --state or --parameters, draw --png, one a seed.');
let output;
if (args.has('validate')) {
  const errors = portalErrors(JSON.parse(await readFile(args.get('validate'), 'utf8')));
  output = { valid: !errors.length, errors };
  if (errors.length) process.exitCode = 1;
} else if (args.has('batch') || args.has('state') || args.has('parameters')) {
  // Several seeds, a map's region, or brief parameter overrides: the region builder loop (53.1).
  const number = name => args.has(name) ? { [name]: Number(args.get(name)) } : {};
  const count = Number(args.get('batch') ?? 1);
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error('Batch count must be from 1 to 100.');
  let source;
  if (args.has('state')) {
    const state = mapLabState(JSON.parse(await readFile(args.get('state'), 'utf8')));
    if (state.region === undefined) throw new Error('--state needs a Map Lab state with a region, as Copy link or MCP map_generate gives one.');
    const preview = state.preview && { [state.preview === 'sketch' ? 'checkpointSketch' : 'checkpointCrossing']: true };
    source = { map: { seed: state.seed, params: state.params, experiments: state.experiments }, region: state.region, ...(preview && !args.has('parameters') ? { parameters: preview } : {}) };
  } else if (args.has('brief')) source = { brief: JSON.parse(await readFile(args.get('brief'), 'utf8')) };
  else source = { type: args.get('type') ?? 'depot', shape: args.get('shape') ?? 'rectangle', ...number('width'), ...number('height') };
  const { pictures, state, ...result } = regionBuild({
    ...source, ...number('seed'), count, picture: args.has('png'),
    ...(args.has('parameters') ? { parameters: JSON.parse(args.get('parameters')) } : {}),
  });
  // One picture a run that built, named for its seed when there are several.
  const built = result.runs.filter(run => run.picture);
  for (const [i, png] of pictures.entries())
    await writeFile(count === 1 ? args.get('png') : args.get('png').replace(/(\.png)?$/i, `-${built[i].seed}.png`), png);
  output = { ...result, ...(state ? { link: await labLink(state) } : {}) };
  if (!result.valid) process.exitCode = 1;
} else {
  const number = name => args.has(name) ? { [name]: Number(args.get(name)) } : {};
  const brief = args.has('brief') ? JSON.parse(await readFile(args.get('brief'), 'utf8'))
    : regionExample({ type: args.get('type') ?? 'depot', seed: 4217, ...number('seed'), shape: args.get('shape') ?? 'rectangle', ...number('width'), ...number('height') });
  output = buildRegion(brief);
  // A picture of the built region (22.8 rule 5), drawn as the Map Lab draws it; the result itself is unchanged.
  if (args.has('png') || args.has('svg')) {
    const drawn = picture([output]);
    if (args.has('png')) await writeFile(args.get('png'), picturePng(drawn));
    if (args.has('svg')) await writeFile(args.get('svg'), pictureSvg(drawn));
  }
}
const json = JSON.stringify(output, null, 2) + '\n';
if (args.has('out')) await writeFile(args.get('out'), json); else process.stdout.write(json);
