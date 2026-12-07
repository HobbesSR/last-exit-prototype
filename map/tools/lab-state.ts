/**
 * The Map Lab's state document and link (22.8 rules 2 and 3, #1674): the inputs that reproduce
 * what the World tab shows, so the CLI and MCP can hand a person "this seed, with these toggles,
 * this region in focus" and the lab opens it. It runs in Node and the browser alike. The
 * experiment toggles are applied here, once, so the lab, CLI and MCP build the same map.
 */
import { jsonFragment, jsonFromFragment } from '../micro/brief-link.ts';
import { checkpointEndsLibrary } from '../macro/src/chain/checkpoint-ends.ts';
import type { ChainLibrary } from '../macro/src/chain/library.ts';
import type { SkeletonAlgorithm } from '../macro/src/chain/skeleton.ts';
import type { ChainParams } from '../macro/src/chain/types.ts';
import { chainParams } from './core.ts';

export const MAP_LAB_STATE_VERSION = 1;
/** Where the game's dev server serves the Map Lab (53.1). */
export const MAP_LAB_PATH = '/dev/map';
export const SKELETON_ALGORITHMS: readonly SkeletonAlgorithm[] = ['kruskal', 'wilson', 'prim'];
/** The Extra open shares the lab offers (#883). */
export const SKELETON_EXTRA_OPEN = [0, 0.15, 0.3] as const;
/** The default Extra open share, as the lab's menu selects it. */
const DEFAULT_EXTRA_OPEN = 0.15;
/** Region previews that rebuild the focused region with a brief parameter (53.1, #1631 and #1662); checkpoints only. */
export const REGION_PREVIEWS = ['sketch', 'crossing'] as const;
export type RegionPreview = typeof REGION_PREVIEWS[number];

/** The World tab's library-level experiment toggles; each is off when omitted. */
export interface MapExperiments {
  /** The connectivity skeleton (#883, 42.42). */
  skeleton?: SkeletonAlgorithm;
  /** With `skeleton`, the share of other seams also forced open. */
  skeletonExtraOpen?: number;
  /** Checkpoint lane ends (#1664, 42.91). */
  checkpointEnds?: boolean;
}

export interface MapLabState {
  tool: 'map';
  version: typeof MAP_LAB_STATE_VERSION;
  seed: string;
  params: ChainParams;
  experiments: MapExperiments;
  /** A region id to select and frame once the map is built. */
  region?: string;
  /** With `region`, a preview to switch on for it. */
  preview?: RegionPreview;
  /** Fields a newer lab wrote are kept and ignored (22.8 rule 2). */
  [unknown: string]: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Checked experiment toggles; anything unknown or out of range is refused with a reason. */
export function mapExperiments(value: unknown = {}): MapExperiments {
  if (!isObject(value)) throw new Error('experiments must be an object');
  const known = ['skeleton', 'skeletonExtraOpen', 'checkpointEnds'];
  const unknown = Object.keys(value).filter((key) => !known.includes(key));
  if (unknown.length) throw new Error(`unknown experiment ${unknown.join(', ')}; the World tab's are ${known.join(', ')}`);
  const { skeleton, skeletonExtraOpen, checkpointEnds } = value;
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
  if (checkpointEnds !== undefined) {
    if (typeof checkpointEnds !== 'boolean') throw new Error('experiments.checkpointEnds must be true or false');
    if (checkpointEnds) result.checkpointEnds = true;
  }
  return result;
}

/**
 * A library with the experiment toggles applied, as the World tab applies them over its chosen
 * source. Without a skeleton the library's own is cleared, since "off" is stated (review 721).
 */
export function experimentLibrary({ connectivitySkeleton: _, ...library }: ChainLibrary, experiments: MapExperiments = {}): ChainLibrary {
  const toggled: ChainLibrary = {
    ...library,
    ...(experiments.skeleton !== undefined ? { connectivitySkeleton: { algorithm: experiments.skeleton, extraOpenShare: experiments.skeletonExtraOpen ?? DEFAULT_EXTRA_OPEN, shortcutPriority: true } } : {}),
  };
  return experiments.checkpointEnds ? checkpointEndsLibrary(toggled) : toggled;
}

/** A checked state document. An unsupported tool or version is refused with a reason. */
export function mapLabState(value: unknown): MapLabState {
  if (!isObject(value)) throw new Error('a Map Lab state must be an object');
  if (value.tool !== 'map') throw new Error(`a Map Lab state has tool "map", not ${JSON.stringify(value.tool)}`);
  if (value.version !== MAP_LAB_STATE_VERSION) throw new Error(`this Map Lab reads state version ${MAP_LAB_STATE_VERSION}, not ${JSON.stringify(value.version)}`);
  if (typeof value.seed !== 'string' && typeof value.seed !== 'number') throw new Error('a Map Lab state needs a seed');
  if (value.region !== undefined && typeof value.region !== 'string') throw new Error('region must be a region id');
  if (value.preview !== undefined) {
    if (!REGION_PREVIEWS.includes(value.preview as RegionPreview)) throw new Error(`preview must be one of ${REGION_PREVIEWS.join(', ')}`);
    if (value.region === undefined) throw new Error('preview goes with a region');
  }
  return {
    ...value,
    tool: 'map',
    version: MAP_LAB_STATE_VERSION,
    seed: String(value.seed),
    params: chainParams(value.params === undefined ? {} : (value.params as object)),
    experiments: mapExperiments(value.experiments),
  } as MapLabState;
}

/** The state of a map built from these inputs, as the faces describe it. */
export function stateOf(seed: unknown, params: object = {}, experiments: MapExperiments = {}, focus: { region?: string; preview?: RegionPreview } = {}): MapLabState {
  return mapLabState({ tool: 'map', version: MAP_LAB_STATE_VERSION, seed, params, experiments, ...focus });
}

const KEY = 'state';

/** The fragment, with its `#`, that carries a state document. */
export const mapLabFragment = (state: MapLabState): Promise<string> => jsonFragment(KEY, state);

/** The state a fragment carries, or null when it carries none. A malformed or unsupported one throws. */
export async function mapLabStateFromFragment(fragment: string): Promise<MapLabState | null> {
  const value = await jsonFromFragment(KEY, fragment);
  return value === null ? null : mapLabState(value);
}

/** A link that opens the Map Lab on a state, on the dev server at `origin`. */
export async function mapLabLink(state: MapLabState, origin: string): Promise<string> {
  return `${origin.replace(/\/+$/, '')}${MAP_LAB_PATH}${await mapLabFragment(state)}`;
}
