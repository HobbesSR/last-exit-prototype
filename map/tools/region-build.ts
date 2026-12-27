/**
 * The region builder loop's core (#1674, 53.1 "Region builder loop"): build one region type over
 * consecutive seeds and report what each build holds and whether it keeps its portal promise,
 * optionally with a picture of each (22.8 rule 5). The brief is a synthetic example (as the micro
 * lab's), a brief of one's own, or a region of a generated map, which is drawn among its
 * neighbours and comes with a Map Lab link. `tools/micro-region.mjs` and MCP `region_build` both
 * call it, so they agree.
 */
import { authoredReferenceErrors, compileAuthoredReference, createAuthoredReference, type AuthoredRegionReference } from '../micro/authored-reference.ts';
import { buildRegion, briefErrors } from '../micro/region-types.ts';
import { regionExample } from '../micro/region-examples.ts';
import type { RegionShape } from '../micro/region-examples.ts';
import { elementShapes } from '../micro/geometry.ts';
import { validatePortalReach } from '../micro/portals.ts';
import type { BuiltRegion, RegionBrief } from '../micro/types.ts';
import { assertObject, bundledLibrary, chainParams, generate } from './core.ts';
import { experimentLibrary, mapExperiments, mapLabState, stateOf } from './lab-state.ts';
import type { ChainLibrary } from '../macro/src/chain/library.ts';
import type { MapExperiments, MapLabState } from './lab-state.ts';
import { picture, pictureFacts, picturePng, siteCounts } from './picture.ts';
import { validateLabState, type ToolState } from './tool-state.ts';

export const MAX_REGION_COUNT = 100;
/** The synthetic example's default seed, as the micro lab and `tools/micro-region.mjs` use. */
export const EXAMPLE_SEED = 4217;

/** Where the brief comes from: exactly one of `type`, `brief` or `map`. */
export interface RegionBuildRequest {
  /** A region type, built on a synthetic example brief of `shape`, `width` × `height` cells. */
  type?: string;
  state?: ToolState;
  shape?: RegionShape;
  width?: number;
  height?: number;
  /** A brief of one's own. */
  brief?: RegionBrief;
  /** A generated map's region: the map's seed, params and experiment toggles, and the region id. */
  map?: { seed: string | number; params?: object; experiments?: MapExperiments; library?: ChainLibrary };
  region?: string;
  /** The first seed built; by default the example's, or the brief's own. */
  seed?: number;
  /** Consecutive seeds to build from `seed`. */
  count?: number;
  /** Brief parameters laid over the brief's own, such as a brief-level experiment's switch. */
  parameters?: RegionBrief['parameters'];
  picture?: boolean;
}

export interface RegionRun {
  seed: number;
  ms: number;
  valid: boolean;
  errors?: string[];
  warnings?: string[];
  manifest?: BuiltRegion['manifest'];
  elements?: number;
  coreElements?: Record<string, number>;
  loot?: Record<string, number>;
  picture?: ReturnType<typeof pictureFacts>;
}

export interface RegionBuildResult {
  type: string;
  /** With `map`, the region id and the state that opens it in the Map Lab. */
  region?: string;
  state?: MapLabState;
  /** Why the state doesn't show everything this call built, when it doesn't. */
  stateNote?: string;
  count: number;
  valid: boolean;
  runs: RegionRun[];
  /** With `picture`, one PNG a run that built, in run order. */
  pictures: Uint8Array[];
}

/** The region's own portal promise, checked from its emitted geometry (elective, 51 principle 9). */
export const portalErrors = (region: BuiltRegion): string[] =>
  validatePortalReach({ ...region.brief, blockers: region.elements.flatMap((e) => elementShapes(e)) }).errors;

const integer = (value: unknown, name: string, min: number, max: number): number => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  return n;
};

export function regionBuild(request: RegionBuildRequest): RegionBuildResult {
  let r = assertObject(request, 'the request') as RegionBuildRequest;
  let authored: { document: AuthoredRegionReference; fillName: string } | undefined;
  if (r.state !== undefined) {
    if (['type', 'brief', 'map'].some(key => r[key as keyof RegionBuildRequest] !== undefined)) throw new Error('give state or another region source, not both');
    const { state, ...options } = r;
    const view = regionToolState(state);
    if (view.document && (view.tool === 'micro' || view.tool === 'region-editor')) {
      const document = view.document as AuthoredRegionReference;
      const index = view.tool === 'region-editor' ? Number(view.fill ?? 0) : 0;
      authored = { document, fillName: document.fills[index].name };
      r = { ...options, brief: document.brief };
    } else r = { ...options, ...regionRequestFromState(view) };
  }
  const sources = (['type', 'brief', 'map'] as const).filter((key) => r[key] !== undefined);
  if (sources.length !== 1) throw new Error('give exactly one of type (a synthetic example), brief, or map with region');
  if (r.region !== undefined && r.map === undefined) throw new Error('region names a region of map');
  if (r.type === undefined && (r.shape !== undefined || r.width !== undefined || r.height !== undefined))
    throw new Error('shape, width and height shape the synthetic example of type');
  const pictured = r.picture === true;
  const count = r.count === undefined ? 1 : integer(r.count, 'count', 1, MAX_REGION_COUNT);
  if (authored && (count !== 1 || r.seed !== undefined || r.parameters !== undefined))
    throw new Error('An authored fill is a single snapshot. Seed, batch and parameter overrides require a generated brief.');
  const parameters = r.parameters === undefined ? {} : assertObject(r.parameters, 'parameters');
  for (const [key, value] of Object.entries(parameters))
    if (!['string', 'number', 'boolean'].includes(typeof value)) throw new Error(`parameters.${key} must be a string, number or boolean, as a brief's are`);

  let brief: RegionBrief;
  let context: readonly BuiltRegion[] | undefined;
  let state: MapLabState | undefined, stateNote: string | undefined;
  if (r.type !== undefined) {
    brief = regionExample({
      type: r.type, seed: EXAMPLE_SEED, shape: r.shape ?? 'rectangle',
      ...(r.width === undefined ? {} : { width: Number(r.width) }), ...(r.height === undefined ? {} : { height: Number(r.height) }),
    });
  } else if (r.brief !== undefined) {
    brief = assertObject(r.brief, 'brief') as unknown as RegionBrief;
  } else {
    const at = assertObject(r.map, 'map');
    if (typeof r.region !== 'string') throw new Error('map goes with region, a region id of that map');
    const params = chainParams(at.params === undefined ? {} : assertObject(at.params, 'map.params'));
    const experiments = mapExperiments(at.experiments);
    const library = at.library === undefined ? bundledLibrary(params) : assertObject(at.library, 'map.library') as unknown as ChainLibrary;
    const map = generate(at.seed, params, experimentLibrary(library, experiments));
    const stored = map.results.find((result) => result.brief.id === r.region);
    if (!stored) throw new Error(`no region ${r.region} in map ${map.layout.seed}; it has ${map.results.map((result) => result.brief.id).join(', ')}`);
    brief = stored.brief;
    context = map.results;
    // The link opens the stored map, so it shows the first build only when that is the map's own.
    const unshown = [
      ...(Object.keys(parameters).length ? ['brief parameters'] : []),
      ...(r.seed !== undefined && Number(r.seed) !== brief.seed ? ['seeds other than the brief\'s own'] : []),
      ...(count > 1 ? ['seeds after the first'] : []),
    ];
    state = { ...stateOf(map.layout.seed, params, experiments, { region: r.region }), ...(at.library === undefined ? {} : { library }) };
    if (unshown.length) stateNote = `the Map Lab link opens the map's own region, so it doesn't show ${unshown.join(' or ')}`;
  }
  const first = r.seed === undefined ? brief.seed : integer(r.seed, 'seed', Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - count);

  const runs: RegionRun[] = [], pictures: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const seed = first + i, start = performance.now();
    try {
      const compiled = authored && compileAuthoredReference(authored.document, authored.fillName);
      const built = compiled?.result ?? buildRegion({ ...brief, seed, parameters: { ...brief.parameters, ...(parameters as RegionBrief['parameters']) } });
      const ms = performance.now() - start, errors = portalErrors(built);
      const run: RegionRun = { seed, ms, valid: !errors.length, ...(errors.length ? { errors } : {}), manifest: built.manifest, ...siteCounts([built]) };
      if (compiled?.warnings.length) run.warnings = compiled.warnings;
      if (pictured) {
        // A map's region is drawn among its neighbours, as the map holds them, with this build in its place.
        const drawn = context
          ? picture(context.map((result) => result.brief.id === brief.id ? built : result), { region: brief.id })
          : picture([built]);
        run.picture = pictureFacts(drawn);
        pictures.push(picturePng(drawn));
      }
      runs.push(run);
    } catch (error) {
      runs.push({ seed, ms: performance.now() - start, valid: false, errors: [error instanceof Error ? error.message : String(error)] });
    }
  }
  return {
    type: brief.type, ...(r.map !== undefined ? { region: brief.id } : {}), ...(state ? { state } : {}), ...(stateNote ? { stateNote } : {}),
    count, valid: runs.every((run) => run.valid), runs, pictures,
  };
}

/** Validate portable micro and Generation Trace inputs without involving a browser. */
export function regionToolState(value: unknown): ToolState {
  const state = structuredClone(validateLabState(value));
  if (state.tool === 'map') return mapLabState(state) as ToolState;
  if (!['micro', 'generation', 'region-workshop', 'region-editor'].includes(state.tool)) throw new Error(`Unsupported region tool state ${state.tool}`);
  if (state.tool === 'region-editor' && state.document === undefined) {
    if (!state.brief) throw new Error('Open a region before building an editor state');
    state.document = createAuthoredReference(state.brief as RegionBrief, '', state.bodyProfile as 'live' | 'cell' | undefined);
    delete state.brief;
  }
  if (state.document !== undefined && (state.tool === 'micro' || state.tool === 'region-editor')) {
    const errors = authoredReferenceErrors(state.document);
    if (errors.length) throw new Error(errors.join(' '));
    const doc = state.document as AuthoredRegionReference;
    const index = state.fill ?? 0;
    if (state.tool === 'region-editor' && (!Number.isInteger(index) || !doc.fills[Number(index)])) throw new Error('Invalid editor fill index');
  } else {
    const brief = assertObject(state.brief, 'state.brief') as unknown as RegionBrief;
    const errors = briefErrors(brief);
    if (errors.length) throw new Error(`Invalid brief: ${errors.join(' ')}`);
    if (state.tool === 'generation' && brief.type !== 'block') throw new Error('Generation Trace needs a block brief');
  }
  if (state.tool === 'generation' && state.stage !== undefined && !['region', 'decomposition', 'generated', 'walk'].includes(String(state.stage))) throw new Error('Unknown Generation Trace stage');
  if (state.role !== undefined && !['contestant', 'gladiator'].includes(String(state.role))) throw new Error('Unknown walker role');
  if (state.camera !== undefined) {
    const camera = assertObject(state.camera, 'camera');
    if (![camera.x, camera.y, camera.zoom].every(value => typeof value === 'number' && Number.isFinite(value)) || Number(camera.zoom) < 0.5 || Number(camera.zoom) > 8) throw new Error('Invalid preview camera');
  }
  if (state.walker != null) {
    const walker = assertObject(state.walker, 'walker');
    if (![walker.x, walker.y].every(value => typeof value === 'number' && Number.isFinite(value))) throw new Error('Invalid walker position');
  }
  if (state.gates !== undefined && (!Array.isArray(state.gates) || state.gates.some(value => typeof value !== 'boolean'))) throw new Error('Invalid gate states');
  return state;
}

function regionRequestFromState(state: ToolState): RegionBuildRequest {
  if (state.tool === 'map') {
    if (typeof state.region !== 'string') throw new Error('--state needs a Map Lab state with a region, as Copy link or MCP map_generate gives one.');
    const { skeleton, skeletonExtraOpen, shipyardFences, plantLayout, spareGround, depotLayout, hallLayout, compoundLayout, ruinsLayout, blockLayout, districtLayout, lootProfile, rubbleSkins, vehicles } = state.experiments as MapExperiments;
    return { map: { seed: state.seed as string, params: state.params as object, experiments: { skeleton, skeletonExtraOpen, shipyardFences, plantLayout, spareGround, depotLayout, hallLayout, compoundLayout, ruinsLayout, blockLayout, districtLayout, lootProfile, rubbleSkins, vehicles }, ...(state.library === undefined ? {} : { library: state.library as ChainLibrary }) }, region: state.region };
  }
  return { brief: state.brief as RegionBrief };
}

/** A stored map can always open. A failed build has no preview, but a built region
 * that failed its portal check still has a manifest and can be inspected. */
export function regionBuildState(request: RegionBuildRequest, result: RegionBuildResult): ToolState | undefined {
  if (!result.state && !result.runs[0].manifest) return undefined;
  const state = request.state === undefined ? undefined : regionToolState(request.state);
  if (result.state) return { ...state, ...result.state, experiments: state?.experiments ?? result.state.experiments } as ToolState;
  if (state?.document && (state.tool === 'micro' || state.tool === 'region-editor')) return state;
  const source = state ? regionRequestFromState(state) : request;
  const brief = source.brief ?? regionExample({ type: source.type, shape: source.shape ?? 'rectangle', seed: EXAMPLE_SEED,
    ...(source.width === undefined ? {} : { width: source.width }), ...(source.height === undefined ? {} : { height: source.height }) });
  return regionToolState({ ...state, tool: state?.tool ?? 'micro', version: 1,
    brief: { ...brief, seed: result.runs[0].seed, parameters: { ...brief.parameters, ...request.parameters } } });
}

/** The same elective portal-promise check used by the micro lab and CLI. */
export function regionValidate(value: unknown): { valid: boolean; errors: string[] } {
  try {
    const region = assertObject(value, 'region') as unknown as BuiltRegion;
    if (region.version !== 'region-2') throw new Error('Expected a region-2 result');
    const errors = briefErrors(region.brief);
    if (!Array.isArray(region.elements)) errors.push('region.elements must be an array');
    if (errors.length) return { valid: false, errors };
    const portal = portalErrors(region);
    return { valid: !portal.length, errors: portal };
  } catch (error) {
    return { valid: false, errors: [error instanceof Error ? error.message : String(error)] };
  }
}
