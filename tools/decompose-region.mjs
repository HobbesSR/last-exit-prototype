import { saveLabPreview } from './lab-preview.mts';
import { authoringLink, readDecompositionState } from '../map/tools/authoring.ts';
import { devOrigin } from '../map/tools/dev-origin.mts';
import { invokeAuthoringTool } from '../map/tools/authoring-mcp.mts';
import { readFile, writeFile } from 'node:fs/promises';
import { decompositionExample, planExample } from '../map/micro/decomposition/example.ts';
import { validateDecompositionPlan } from '../map/micro/decomposition/validate.ts';
import { options } from './options.mjs';

const args = options(process.argv.slice(2), ['shape', 'spec', 'beam', 'residual-penalty', 'piece-penalty', 'validate', 'state', 'out', 'png'], argument => `Invalid option ${argument}. Use --shape=neck --beam=8 --out=plan.json, --spec=context.json, or --validate=plan.json.`, { unique: true });
if (args.has('state')) {
  if ([...args.keys()].some(key => !['state', 'out', 'png'].includes(key))) throw new Error('State cannot be combined with generation or validation options.');
  const result = await invokeAuthoringTool('decompose_region', {
    state: JSON.parse(await readFile(args.get('state'), 'utf8')),
    out: args.get('out'), picture: args.has('png'),
  });
  const value = args.has('png') ? await saveLabPreview(result, args.get('png')) : result;
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
} else {
  if (args.has('validate') && [...args.keys()].some(k => !['validate', 'out'].includes(k))) throw new Error('Validation cannot be combined with generation options.');
  if (args.has('spec') && args.has('shape')) throw new Error('Choose a custom context or an example shape.');
  let output;
  if (args.has('validate')) {
    const errors = validateDecompositionPlan(JSON.parse(await readFile(args.get('validate'), 'utf8')));
    output = { valid: !errors.length, errors, scope: 'ownership, interfaces and score accounting; generator utility requires its registry' };
    if (errors.length) process.exitCode = 1;
  } else {
    const input = args.has('spec') ? JSON.parse(await readFile(args.get('spec'), 'utf8')) : decompositionExample(args.get('shape') ?? 'neck');
    const policy = {
      ...(args.has('beam') ? { beamWidth: Number(args.get('beam')) } : {}),
      ...(args.has('residual-penalty') ? { residualComponentPenalty: Number(args.get('residual-penalty')) } : {}),
      ...(args.has('piece-penalty') ? { piecePenalty: Number(args.get('piece-penalty')) } : {}),
    };
    const view = { tool: 'decomposition', version: 1, input, mode: 'flat', shape: args.get('shape') ?? 'neck', options: policy };
    if (args.has('png')) {
      const result = await invokeAuthoringTool('decompose_region', { state: view, picture: true });
      const value = await saveLabPreview(result, args.get('png'));
      output = value.result;
      process.stderr.write(`Decomposition: ${value.link}\n`);
    } else {
      output = planExample(input, policy);
      // The CLI also accepts policies outside the controls' range.
      try {
        const link = await authoringLink(readDecompositionState(view), devOrigin());
        process.stderr.write(`Decomposition: ${link}\n`);
      } catch (error) {
        process.stderr.write(`No lab link: ${error.message}\n`);
      }
    }
  }
  const json = JSON.stringify(output, null, 2) + '\n';
  if (args.has('out')) await writeFile(args.get('out'), json); else process.stdout.write(json);
}
