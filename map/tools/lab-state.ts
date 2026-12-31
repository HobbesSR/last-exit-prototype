/**
 * The Map Lab's state document and link (22.8 rules 2 and 3, #1674): the inputs that reproduce
 * what the World tab shows, so the CLI and MCP can hand a person "this seed, with these toggles,
 * this region in focus" and the lab opens it. It runs in Node and the browser alike. The
 * experiment toggles are applied here, once, so the lab, CLI and MCP build the same map.
 */
import { stateFragment, stateFromFragment } from './tool-state.ts';
import type { ChainLibrary } from '../macro/src/chain/library.ts';
import type { SkeletonAlgorithm } from '../macro/src/chain/skeleton.ts';
import type { ChainParams } from '../macro/src/chain/types.ts';
import { bundledLibrary, chainParams } from './core.ts';
import type { LiveRegionParams } from '../live.ts';
import { withRegionParams } from '../chain.ts';

export const MAP_LAB_STATE_VERSION = 1;
/** Where the game's dev server serves the Map Lab (53.1). */
export const MAP_LAB_PATH = '/dev/map';
export const SKELETON_ALGORITHMS: readonly SkeletonAlgorithm[] = ['kruskal', 'wilson', 'prim'];
/** The Extra open shares the lab offers (#883). */
export const SKELETON_EXTRA_OPEN = [0, 0.15, 0.3] as const;
/** The default Extra open share, as the lab's menu selects it. */
const DEFAULT_EXTRA_OPEN = 0.15;

/** The World tab's library-level experiment toggles; each is off when omitted. */
export interface MapExperiments {
  /** The connectivity skeleton (#883, 42.42). */
  skeleton?: SkeletonAlgorithm;
  /** With `skeleton`, the share of other seams also forced open. */
  skeletonExtraOpen?: number;
  regionYards?: 'on';
  hazardSites?: 'on';
  sceneLighting?: 'on';
}

/** The preview's library switches, which any region or map can be built with. */
export const PREVIEW_EXPERIMENTS: Readonly<MapExperiments> = { regionYards: 'on', hazardSites: 'on', sceneLighting: 'on' };
/** Everything `npm run dev:preview` turns on for a room: those switches, and the arena's edge and tier field, which are chain params. */
export const PREVIEW_ROOM: Readonly<LiveRegionParams> = { arenaEdge: 'enclosing', tierField: 'smooth', ...PREVIEW_EXPERIMENTS };
export const REGION_EXPERIMENTS = ['regionYards', 'hazardSites', 'sceneLighting'] as const;

/**
 * Toggles older links may carry, whose behavior became the bundled library's or the builders' own (#1656, #1965, #2163, #1743).
 * They are dropped, so such a link opens the map as it is now.
 */
const ADOPTED = ['checkpointEnds', 'regionPilots', 'shipyardFences', 'plantLayout', 'spareGround', 'depotLayout', 'hallLayout', 'compoundLayout', 'ruinsLayout', 'blockLayout', 'districtLayout', 'lootProfile', 'rubbleSkins', 'vehicles', 'moodLights'];
const live = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([key]) => !ADOPTED.includes(key)));

export interface MapLabState {
  tool: 'map';
  version: typeof MAP_LAB_STATE_VERSION;
  seed: string;
  params: ChainParams;
  experiments: MapExperiments;
  /** A region id to select and frame once the map is built. */
  region?: string;
  camera?: { x: number; y: number; zoom: number };
  selection?: { x: number; y: number };
  layers?: Record<string, { on: boolean; opacity: number }>;
  library?: ChainLibrary;
  placement?: { attempt: number; index: number; seams: string; recorded: boolean };
  /** Fields a newer lab wrote are kept and ignored (22.8 rule 2). */
  [unknown: string]: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Checked experiment toggles; anything unknown or out of range is refused with a reason. */
export function mapExperiments(value: unknown = {}): MapExperiments {
  if (!isObject(value)) throw new Error('experiments must be an object');
  const toggles = live(value), known = ['skeleton', 'skeletonExtraOpen', ...REGION_EXPERIMENTS];
  const unknown = Object.keys(toggles).filter((key) => !known.includes(key));
  if (unknown.length) throw new Error(`unknown experiment ${unknown.join(', ')}; the World tab's are ${known.join(', ')}`);
  const { skeleton, skeletonExtraOpen } = toggles;
  const result: MapExperiments = {};
  if (skeleton !== undefined && skeleton !== 'off') {
    if (!SKELETON_ALGORITHMS.includes(skeleton as SkeletonAlgorithm)) throw new Error(`experiments.skeleton must be off or one of ${SKELETON_ALGORITHMS.join(', ')}`);
    result.skeleton = skeleton as SkeletonAlgorithm;
  }
  if (skeletonExtraOpen !== undefined) {
    if (result.skeleton === undefined) throw new Error('experiments.skeletonExtraOpen goes with a skeleton');
    if (!SKELETON_EXTRA_OPEN.includes(skeletonExtraOpen as never)) throw new Error(`experiments.skeletonExtraOpen must be one of ${SKELETON_EXTRA_OPEN.join(', ')}`);
    result.skeletonExtraOpen = skeletonExtraOpen as number;
  } else if (result.skeleton !== undefined) result.skeletonExtraOpen = DEFAULT_EXTRA_OPEN;
  for (const name of REGION_EXPERIMENTS) {
    const value = toggles[name];
    if (value !== undefined && value !== 'off') {
      if (value !== 'on') throw new Error(`experiments.${name} must be off or on`);
      result[name] = value;
    }
  }
  return result;
}

/**
 * A library with the experiment toggles applied, as the World tab applies them over its chosen
 * source. Without a skeleton the library's own is cleared, since "off" is stated (review 721).
 */
export function experimentLibrary({ connectivitySkeleton: _, ...library }: ChainLibrary, experiments: MapExperiments = {}): ChainLibrary {
  const params = experimentParameters(experiments);
  return {
    ...(Object.keys(params).length ? withRegionParams(library, params) : library),
    ...(experiments.skeleton !== undefined ? { connectivitySkeleton: { algorithm: experiments.skeleton, extraOpenShare: experiments.skeletonExtraOpen ?? DEFAULT_EXTRA_OPEN, shortcutPriority: true } } : {}),
  };
}

export function experimentParameters(experiments: MapExperiments): Record<string, string> {
  const { regionYards, hazardSites, sceneLighting } = experiments;
  return Object.fromEntries(Object.entries({ regionYards, hazardSites, sceneLighting }).filter(([, value]) => value !== undefined)) as Record<string, string>;
}

/** The browser and both text faces apply experiment switches to the same source draft. */
export function mapStateLibrary(state: Pick<MapLabState, 'params' | 'library' | 'experiments'>): ChainLibrary {
  return experimentLibrary(state.library ?? bundledLibrary(state.params), state.experiments);
}

/**
 * A saved view may travel through an older lab. Only send controls this build
 * understands to the generator, and carry the others back out on the link.
 */
export function stateExperiments(value: unknown = {}, controls?: MapExperiments): MapExperiments {
  if (!isObject(value)) throw new Error('experiments must be an object');
  const { skeleton, skeletonExtraOpen, regionYards, hazardSites, sceneLighting, ...extras } = live(value);
  return { ...extras, ...mapExperiments(controls ?? { skeleton, skeletonExtraOpen, regionYards, hazardSites, sceneLighting }) };
}

/** A checked state document. An unsupported tool or version is refused with a reason. */
export function mapLabState(value: unknown): MapLabState {
  if (!isObject(value)) throw new Error('a Map Lab state must be an object');
  if (value.tool !== 'map') throw new Error(`a Map Lab state has tool "map", not ${JSON.stringify(value.tool)}`);
  if (value.version !== MAP_LAB_STATE_VERSION) throw new Error(`this Map Lab reads state version ${MAP_LAB_STATE_VERSION}, not ${JSON.stringify(value.version)}`);
  if (typeof value.seed !== 'string' && typeof value.seed !== 'number') throw new Error('a Map Lab state needs a seed');
  if (value.region !== undefined && typeof value.region !== 'string') throw new Error('region must be a region id');
  if (value.library !== undefined && !isObject(value.library)) throw new Error('library must be a chain draft');
  if (value.camera !== undefined && (!isObject(value.camera)
    || !Number.isFinite(value.camera.x) || !Number.isFinite(value.camera.y)
    || typeof value.camera.zoom !== "number" || !Number.isFinite(value.camera.zoom) || value.camera.zoom <= 0)) {
    throw new Error("camera needs finite x, y and positive zoom");
  }
  if (value.selection !== undefined && (!isObject(value.selection)
    || !Number.isSafeInteger(value.selection.x) || !Number.isSafeInteger(value.selection.y))) {
    throw new Error("selection needs an integer cell");
  }
  if (value.layers !== undefined && (!isObject(value.layers) || Object.values(value.layers).some(layer =>
    !isObject(layer) || typeof layer.on !== "boolean" || typeof layer.opacity !== "number" ||
    !Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1))) throw new Error("invalid layer settings");
  if (value.placement !== undefined && (!isObject(value.placement) ||
    !Number.isSafeInteger(value.placement.attempt) || Number(value.placement.attempt) < 0 ||
    !Number.isSafeInteger(value.placement.index) || Number(value.placement.index) < 0 ||
    !["connectivity", "authored", "skeleton", "none"].includes(value.placement.seams as string) ||
    typeof value.placement.recorded !== "boolean")) {
    throw new Error("invalid placement settings");
  }
  // The checkpoint previews (`preview`) retired when #1656 adopted the crossing; an older link's is ignored.
  const { preview: _retired, ...rest } = value;
  return {
    ...rest,
    tool: 'map',
    version: MAP_LAB_STATE_VERSION,
    seed: String(value.seed),
    params: chainParams(value.params === undefined ? {} : (value.params as object)),
    experiments: stateExperiments(value.experiments),
  } as MapLabState;
}

/** The state of a map built from these inputs, as the faces describe it. */
export function stateOf(seed: unknown, params: object = {}, experiments: MapExperiments = {}, focus: { region?: string } = {}): MapLabState {
  return mapLabState({ tool: 'map', version: MAP_LAB_STATE_VERSION, seed, params, experiments: mapExperiments(experiments), ...focus });
}

/** Keep the recipe, draft and extensions when the old view no longer applies. */
export function withoutMapView(state: MapLabState): MapLabState {
  const { region, selection, camera, layers, placement, ...recipe } = state;
  return recipe;
}

/** The fragment, with its `#`, that carries a state document. */
export const mapLabFragment = (state: MapLabState): Promise<string> => stateFragment(state);

/** The state a fragment carries, or null when it carries none. A malformed or unsupported one throws. */
export async function mapLabStateFromFragment(fragment: string): Promise<MapLabState | null> {
  return stateFromFragment(fragment, mapLabState);
}

/** A link that opens the Map Lab on a state, on the dev server at `origin`. */
export async function mapLabLink(state: MapLabState, origin: string): Promise<string> {
  return `${origin.replace(/\/+$/, '')}${MAP_LAB_PATH}${await mapLabFragment(state)}`;
}
