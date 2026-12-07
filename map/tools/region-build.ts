/**
 * The region builder loop's core (#1674, 53.1 "Region builder loop"): build one region type over
 * consecutive seeds and report what each build holds and whether it keeps its portal promise,
 * optionally with a picture of each (22.8 rule 5). The brief is a synthetic example (as the micro
 * lab's), a brief of one's own, or a region of a generated map, which is drawn among its
 * neighbours and comes with a Map Lab link. `tools/micro-region.mjs` and MCP `region_build` both
 * call it, so they agree.
 */
import { buildRegion } from '../micro/region-types.ts';
import { regionExample } from '../micro/region-examples.ts';
import type { RegionShape } from '../micro/region-examples.ts';
import { elementShapes } from '../micro/geometry.ts';
import { validatePortalReach } from '../micro/portals.ts';
import type { BuiltRegion, RegionBrief } from '../micro/types.ts';
import { assertObject, bundledLibrary, chainParams, generate } from './core.ts';
import { REGION_PREVIEWS, experimentLibrary, mapExperiments, stateOf } from './lab-state.ts';
import type { MapExperiments, MapLabState, RegionPreview } from './lab-state.ts';
import { picture, pictureFacts, picturePng, siteCounts } from './picture.ts';

export const MAX_REGION_COUNT = 100;
/** The synthetic example's default seed, as the micro lab and `tools/micro-region.mjs` use. */
export const EXAMPLE_SEED = 4217;

/** Where the brief comes from: exactly one of `type`, `brief` or `map`. */
export interface RegionBuildRequest {
  /** A region type, built on a synthetic example brief of `shape`, `width` × `height` cells. */
  type?: string;
  shape?: RegionShape;
  width?: number;
  height?: number;
  /** A brief of one's own. */
  brief?: RegionBrief;
  /** A generated map's region: the map's seed, params and experiment toggles, and the region id. */
  map?: { seed: string | number; params?: object; experiments?: MapExperiments };
  region?: string;
  /** The first seed built; by default the example's, or the brief's own. */
  seed?: number;
  /** Consecutive seeds to build from `seed`. */
  count?: number;
  /** Brief parameters laid over the brief's own: a brief-level experiment such as `checkpointSketch`. */
  parameters?: RegionBrief['parameters'];
  picture?: boolean;
}

export interface RegionRun {
  seed: number;
  ms: number;
  valid: boolean;
  errors?: string[];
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

/** Brief parameter overrides that a Map Lab region preview stands for, by preview. */
const PREVIEW_PARAMETERS: Record<RegionPreview, string> = { sketch: 'checkpointSketch', crossing: 'checkpointCrossing' };

export function regionBuild(request: RegionBuildRequest): RegionBuildResult {
  const r = assertObject(request, 'the request') as RegionBuildRequest;
  const sources = (['type', 'brief', 'map'] as const).filter((key) => r[key] !== undefined);
  if (sources.length !== 1) throw new Error('give exactly one of type (a synthetic example), brief, or map with region');
  if (r.region !== undefined && r.map === undefined) throw new Error('region names a region of map');
  if (r.type === undefined && (r.shape !== undefined || r.width !== undefined || r.height !== undefined))
    throw new Error('shape, width and height shape the synthetic example of type');
  const pictured = r.picture === true;
  const count = r.count === undefined ? 1 : integer(r.count, 'count', 1, MAX_REGION_COUNT);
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
    const map = generate(at.seed, params, experimentLibrary(bundledLibrary(params), experiments));
    const stored = map.results.find((result) => result.brief.id === r.region);
    if (!stored) throw new Error(`no region ${r.region} in map ${map.layout.seed}; it has ${map.results.map((result) => result.brief.id).join(', ')}`);
    brief = stored.brief;
    context = map.results;
    // The link opens the stored map, so it shows the first build only when that is the map's own.
    // The Map Lab offers its previews on checkpoints alone, so only there do they stand for the parameters.
    const preview = brief.type === 'checkpoint'
      ? REGION_PREVIEWS.find((name) => Object.keys(parameters).length === 1 && parameters[PREVIEW_PARAMETERS[name]] === true)
      : undefined;
    const unshown = [
      ...(Object.keys(parameters).length && !preview ? ['parameters other than one Map Lab preview'] : []),
      ...(r.seed !== undefined && Number(r.seed) !== brief.seed ? ['seeds other than the brief\'s own'] : []),
      ...(count > 1 ? ['seeds after the first'] : []),
    ];
    state = stateOf(map.layout.seed, params, experiments, { region: r.region, ...(preview ? { preview } : {}) });
    if (unshown.length) stateNote = `the Map Lab link opens the map's own region, so it doesn't show ${unshown.join(' or ')}`;
  }
  const first = r.seed === undefined ? brief.seed : integer(r.seed, 'seed', Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - count);

  const runs: RegionRun[] = [], pictures: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const seed = first + i, start = performance.now();
    try {
      const built = buildRegion({ ...brief, seed, parameters: { ...brief.parameters, ...(parameters as RegionBrief['parameters']) } });
      const ms = performance.now() - start, errors = portalErrors(built);
      const run: RegionRun = { seed, ms, valid: !errors.length, ...(errors.length ? { errors } : {}), manifest: built.manifest, ...siteCounts([built]) };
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
