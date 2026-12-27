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
import { withCarPark, withCityBlocks, withCompoundComplex, withDemolishedRuins, withDepotCompound, withFullVehicles, withIrregularDistricts, withLaydown, withPlantWorks, withRubbleSkins, withRegionParams } from '../chain.ts';
import { RUBBLE_SKINS } from '../micro/strategies/pile.ts';
import { bundledLibrary, chainParams } from './core.ts';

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
  /** Fence only a shipyard's strong hints (#2050, 54.3). */
  shipyardFences?: 'strong';
  /** Build plants as works with an extra charger (#1834, 54.2). */
  plantLayout?: 'works';
  /** Spread laydown stock over the ground depots and plants leave (54.2). */
  spareGround?: 'laydown';
  /** Lay each depot out as a fenced compound (#1833, 54.2). */
  depotLayout?: 'compound';
  /** Lay each hall out as a car park (#1831, 54.1). */
  hallLayout?: 'car-park';
  /** Build each compound as large joined buildings (#1835, 54.2). */
  compoundLayout?: 'complex';
  /** Build ruins as demolished buildings (#1830, 54.1). */
  ruinsLayout?: 'demolished';
  /** Build block regions as square blocks with sealed middles (#1835, 54.3). */
  blockLayout?: 'city';
  /** Lay out districts irregularly (#2211). */
  districtLayout?: 'irregular';
  /** Use the search loot profile (#2211). */
  lootProfile?: 'search';
  /** Skin low piles of rubble: `mixed`, or one skin everywhere (#1829, 54.1). */
  rubbleSkins?: typeof RUBBLE_SKINS[number];
  /** Full-size vehicles in each junkyard (#1831). */
  vehicles?: 'full';
}

/** Every region switch `npm run dev:preview` passes (22.3): the open batch's layouts, as Corey plays them. */
export const PREVIEW_EXPERIMENTS: Readonly<MapExperiments> = {
  shipyardFences: 'strong', plantLayout: 'works', spareGround: 'laydown', depotLayout: 'compound', hallLayout: 'car-park', compoundLayout: 'complex', ruinsLayout: 'demolished', blockLayout: 'city', districtLayout: 'irregular', lootProfile: 'search', rubbleSkins: 'mixed', vehicles: 'full',
};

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
  // Checkpoint lane ends became the bundled library's own in #1656, so an older link's toggle is ignored.
  const { checkpointEnds: _adopted, regionPilots: _pilots, ...toggles } = value;
  const known = ['skeleton', 'skeletonExtraOpen', 'shipyardFences', 'plantLayout', 'spareGround', 'depotLayout', 'hallLayout', 'compoundLayout', 'ruinsLayout', 'blockLayout', 'districtLayout', 'lootProfile', 'rubbleSkins', 'vehicles'];
  const unknown = Object.keys(toggles).filter((key) => !known.includes(key));
  if (unknown.length) throw new Error(`unknown experiment ${unknown.join(', ')}; the World tab's are ${known.join(', ')}`);
  const { skeleton, skeletonExtraOpen, shipyardFences, plantLayout, spareGround, depotLayout, hallLayout, compoundLayout, ruinsLayout, blockLayout, districtLayout, lootProfile, rubbleSkins, vehicles } = toggles;
  const result: MapExperiments = {};
  if (shipyardFences !== undefined && shipyardFences !== 'all') {
    if (shipyardFences !== 'strong') throw new Error('experiments.shipyardFences must be all or strong');
    result.shipyardFences = shipyardFences;
  }
  if (plantLayout !== undefined && plantLayout !== 'yard') {
    if (plantLayout !== 'works') throw new Error('experiments.plantLayout must be yard or works');
    result.plantLayout = plantLayout;
  }
  if (spareGround !== undefined && spareGround !== 'open') {
    if (spareGround !== 'laydown') throw new Error('experiments.spareGround must be open or laydown');
    result.spareGround = spareGround;
  }
  if (depotLayout !== undefined && depotLayout !== 'yard') {
    if (depotLayout !== 'compound') throw new Error('experiments.depotLayout must be yard or compound');
    result.depotLayout = depotLayout;
  }
  if (hallLayout !== undefined && hallLayout !== 'pillars') {
    if (hallLayout !== 'car-park') throw new Error('experiments.hallLayout must be pillars or car-park');
    result.hallLayout = hallLayout;
  }
  if (compoundLayout !== undefined && compoundLayout !== 'ring') {
    if (compoundLayout !== 'complex') throw new Error('experiments.compoundLayout must be ring or complex');
    result.compoundLayout = compoundLayout;
  }
  if (ruinsLayout !== undefined && ruinsLayout !== 'shells') {
    if (ruinsLayout !== 'demolished') throw new Error('experiments.ruinsLayout must be shells or demolished');
    result.ruinsLayout = ruinsLayout;
  }
  if (blockLayout !== undefined && blockLayout !== 'lots') {
    if (blockLayout !== 'city') throw new Error('experiments.blockLayout must be lots or city');
    result.blockLayout = blockLayout;
  }
  if (districtLayout !== undefined && districtLayout !== 'regular') {
    if (districtLayout !== 'irregular') throw new Error('experiments.districtLayout must be regular or irregular');
    result.districtLayout = districtLayout;
  }
  if (lootProfile !== undefined && lootProfile !== 'standard') {
    if (lootProfile !== 'search') throw new Error('experiments.lootProfile must be standard or search');
    result.lootProfile = lootProfile;
  }
  if (rubbleSkins !== undefined && rubbleSkins !== 'boulder') {
    const skin = RUBBLE_SKINS.find(name => name === rubbleSkins);
    if (!skin) throw new Error(`experiments.rubbleSkins must be boulder, ${RUBBLE_SKINS.join(', ')}`);
    result.rubbleSkins = skin;
  }
  if (vehicles !== undefined && vehicles !== 'small') {
    if (vehicles !== 'full') throw new Error('experiments.vehicles must be small or full');
    result.vehicles = vehicles;
  }
  if (skeleton !== undefined && skeleton !== 'off') {
    if (!SKELETON_ALGORITHMS.includes(skeleton as SkeletonAlgorithm)) throw new Error(`experiments.skeleton must be off or one of ${SKELETON_ALGORITHMS.join(', ')}`);
    result.skeleton = skeleton as SkeletonAlgorithm;
  }
  if (skeletonExtraOpen !== undefined) {
    if (result.skeleton === undefined) throw new Error('experiments.skeletonExtraOpen goes with a skeleton');
    if (!SKELETON_EXTRA_OPEN.includes(skeletonExtraOpen as never)) throw new Error(`experiments.skeletonExtraOpen must be one of ${SKELETON_EXTRA_OPEN.join(', ')}`);
    result.skeletonExtraOpen = skeletonExtraOpen as number;
  } else if (result.skeleton !== undefined) result.skeletonExtraOpen = DEFAULT_EXTRA_OPEN;
  return result;
}

/**
 * A library with the experiment toggles applied, as the World tab applies them over its chosen
 * source. Without a skeleton the library's own is cleared, since "off" is stated (review 721).
 */
export function experimentLibrary({ connectivitySkeleton: _, ...library }: ChainLibrary, experiments: MapExperiments = {}): ChainLibrary {
  const fenced = experiments.shipyardFences ? withRegionParams(library, { shipyardFences: experiments.shipyardFences }) : library;
  const planted = experiments.plantLayout ? withPlantWorks(fenced) : fenced;
  const stocked = experiments.spareGround ? withLaydown(planted) : planted;
  const compounded = experiments.depotLayout ? withDepotCompound(stocked) : stocked;
  const parked = experiments.hallLayout ? withCarPark(compounded) : compounded;
  const joined = experiments.compoundLayout ? withCompoundComplex(parked) : parked;
  const wrecked = experiments.ruinsLayout ? withDemolishedRuins(joined) : joined;
  const built = experiments.blockLayout ? withCityBlocks(wrecked) : wrecked;
  const skinned = experiments.rubbleSkins ? withRubbleSkins(built, experiments.rubbleSkins) : built;
  const vehicled = experiments.vehicles ? withFullVehicles(skinned) : skinned;
  const district = experiments.districtLayout ? withIrregularDistricts(vehicled) : vehicled;
  const profiled = experiments.lootProfile ? withRegionParams(district, { lootProfile: experiments.lootProfile }) : district;
  return {
    ...profiled,
    ...(experiments.skeleton !== undefined ? { connectivitySkeleton: { algorithm: experiments.skeleton, extraOpenShare: experiments.skeletonExtraOpen ?? DEFAULT_EXTRA_OPEN, shortcutPriority: true } } : {}),
  };
}

/** The brief parameters `experiments` give a region of `type`, read off a one-class library so a lone region gets what a map's does. */
export function experimentParameters(type: string, experiments: MapExperiments): Record<string, unknown> {
  const library = { cellClasses: { region: { regionType: type } }, tiles: [], tileSets: [], setPieces: [] } as unknown as ChainLibrary;
  return { ...experimentLibrary(library, experiments).cellClasses.region!.params };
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
  const { skeleton, skeletonExtraOpen, shipyardFences, plantLayout, spareGround, depotLayout, hallLayout, compoundLayout, ruinsLayout, blockLayout, districtLayout, lootProfile, rubbleSkins, vehicles, checkpointEnds: _adopted, regionPilots: _pilots, ...extras } = value;
  return { ...extras, ...mapExperiments(controls ?? { skeleton, skeletonExtraOpen, shipyardFences, plantLayout, spareGround, depotLayout, hallLayout, compoundLayout, ruinsLayout, blockLayout, districtLayout, lootProfile, rubbleSkins, vehicles }) };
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
