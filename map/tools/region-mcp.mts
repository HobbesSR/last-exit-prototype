import { toolOutput } from '../../tools/tool-output.mts';
import { REGION_SHAPES } from '../micro/region-examples.ts';
import { MAX_REGION_COUNT, regionBuild, regionBuildState, regionToolState, regionValidate, type RegionBuildRequest } from './region-build.ts';
import { stateFragment } from './tool-state.ts';
import { devOrigin, labLink } from './dev-origin.mts';
import { MAX_JSON_BYTES } from './core.ts';

export const MAX_PICTURED_REGION_COUNT = 8;
const state = { type: 'object', description: 'Version 1 micro, region-editor, generation, region-workshop or map state with a region' };
export const REGION_TOOLS = [
  { name: 'region_build', description: 'Build bounded consecutive seeds and report manifest, portal check and sites. Accepts lab state, example, brief or map region, with portable lab links and optional PNG images.', inputSchema: { type: 'object', properties: {
    state, type: { type: 'string' }, shape: { enum: REGION_SHAPES.map(shape => shape.id) }, width: { type: 'integer', minimum: 8, maximum: 48 }, height: { type: 'integer', minimum: 8, maximum: 48 },
    brief: { type: 'object' }, map: { type: 'object' }, region: { type: 'string' }, seed: { type: 'integer' }, count: { type: 'integer', minimum: 1, maximum: MAX_REGION_COUNT }, parameters: { type: 'object' }, picture: { type: 'boolean' }, out: { type: 'string' },
  } } },
  { name: 'region_validate', description: 'Check the portal promise of a region-2 result, or rebuild and check the brief from a lab state. Returns valid and errors, with a lab link for state input.', inputSchema: { type: 'object', properties: { region: { type: 'object' }, state, out: { type: 'string' } } } },
];
export async function regionStateLink(state: ReturnType<typeof regionToolState>): Promise<string> {
  if (state.tool === 'map') return labLink(state as Parameters<typeof labLink>[0]);
  const path = state.tool === 'generation' ? '/dev/micro/generation'
    : state.tool === 'region-editor' ? '/dev/micro/editor' : '/dev/micro';
  return `${devOrigin().replace(/\/$/, '')}${path}${await stateFragment(state)}`;
}

export async function invokeRegionTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const result = await regionResponse(name, args);
  if ('images' in result) return { images: result.images, value: await toolOutput(result.value, args.out) };
  return toolOutput(result, args.out);
}

/** CLI output goes directly to stdout or the requested file, independently of the inline MCP budget. */
export async function regionResponse(name: string, args: Record<string, unknown>) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Expected region arguments');
  if (Buffer.byteLength(JSON.stringify(args)) > MAX_JSON_BYTES) throw new Error('Region request exceeds the tool JSON limit');
  if (name === 'region_build') {
    if (args.picture === true && Number(args.count ?? 1) > MAX_PICTURED_REGION_COUNT) throw new Error(`a pictured region_build takes at most ${MAX_PICTURED_REGION_COUNT} seeds`);
    const request = args as RegionBuildRequest;
    const built = regionBuild(request);
    const state = regionBuildState(request, built);
    const { pictures, ...result } = built;
    if (!state) result.stateNote = 'The first seed failed to build, so there is no lab preview.';
    else if (result.count > 1 && state.tool !== 'map') result.stateNote = 'The lab link opens the first seed in this batch.';
    const value = state ? { ...result, state, link: await regionStateLink(state) } : result;
    return args.picture === true ? { images: pictures, value } : value;
  }
  if (name !== 'region_validate') throw new Error(`Unknown region tool ${name}`);
  if ((args.state === undefined) === (args.region === undefined)) throw new Error('Give exactly one region result or state');
  if (args.region !== undefined) return regionValidate(args.region);
  const state = regionToolState(args.state);
  const result = regionBuild({ state });
  return { valid: result.valid, errors: result.runs.flatMap(run => run.errors ?? []), state, link: await regionStateLink(state) };
}
