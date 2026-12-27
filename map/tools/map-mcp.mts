/** Map generation, validation and batches for the shared stdio server (53.1). */
import { chainMapToJson } from '../macro/src/chain/saving.ts';
import { MAX_BATCH_COUNT, assertObject, batch, bundledLibrary, chainParams, checkMap, generate, readMap } from './core.ts';
import { picture, pictureFacts, picturePng } from './picture.ts';
import { experimentLibrary, mapStateLibrary, mapExperiments, mapLabState, stateOf, withoutMapView } from './lab-state.ts';
import { labLink } from './dev-origin.mts';

/** The diagnostic takes about a minute a game map, so a call that runs it is kept short. */
const MAX_DIAGNOSED_BATCH = 5;

type Args = Record<string, unknown>;
const params = { type: 'object', description: 'mode, zoneWidth, zoneHeight, exitCount, contestantCount, hunterCount, starterToolCount (starter tools sited near the first spawn, #1659; omitted asks for none); omitted ones take the game defaults' };
const library = { type: 'object', description: "a library for the generation chain (version 3); when omitted, the bundled library authored for the params' zone size" };
const diagnose = { type: 'boolean', description: "also run the game's per-region portal check, about a minute a game map" };
const experiments = {
  type: 'object',
  description: "the Map Lab World tab's experiment toggles, each off when omitted: skeleton (kruskal, wilson or prim), skeletonExtraOpen (0, 0.15 or 0.3; 0.15 with a skeleton), shipyardFences (all or strong), plantLayout (yard or works), spareGround (open or laydown), depotLayout (yard or compound), hallLayout (pillars or car-park), compoundLayout (ring or complex), ruinsLayout (shells or demolished), blockLayout (lots or city), districtLayout (regular or irregular), lootProfile (standard or search), rubbleSkins (boulder, mixed, slab, brick, earth or waste), vehicles (small or full)",
};

export const MAP_TOOLS = [
  {
    name: 'map_generate',
    description: 'Generate a deterministic map from a seed and recipe options or a Map Lab state. Supply exactly one of seed and state. Returns the wire map, report and Map Lab link. With picture, draw the map or a region and its surroundings, with builder loot and container sites.',
    inputSchema: {
      type: 'object',
      properties: {
        state: { type: 'object', description: 'Map Lab state document' },
        seed: { type: ['string', 'number'] }, params, library, experiments,
        cellSize: { type: 'number', exclusiveMinimum: 0 },
        layoutOnly: { type: 'boolean', description: 'save the Layout alone; reading it rebuilds the regions' },
        picture: { type: 'boolean', description: 'return a PNG of the built map, with its legend and summary; the map itself is left out unless includeMap is true' },
        region: { type: 'string', description: 'with picture: draw this region id and its surroundings, the rest dimmed, and summarize that region alone; the link then opens the Map Lab with that region selected' },
        includeMap: { type: 'boolean', description: 'with picture: also return the map in wire form' },
      },
    },
  },
  {
    name: 'map_validate',
    description: 'Read a saved map from the generation chain with the library it was made from, and report its defects.',
    inputSchema: { type: 'object', required: ['map'], properties: { map: { type: 'object' }, library, diagnose } },
  },
  {
    name: 'map_batch',
    description: `Generate and check up to ${MAX_BATCH_COUNT} maps (${MAX_DIAGNOSED_BATCH} with diagnose), returning metric distributions, defects and failures.`,
    inputSchema: {
      type: 'object',
      properties: {
        seedPrefix: { type: ['string', 'number'] },
        count: { type: 'integer', minimum: 1, maximum: MAX_BATCH_COUNT },
        params, library, diagnose,
      },
    },
  },
];

const optionalObject = (value: unknown, name: string): Args => value === undefined ? {} : assertObject(value, name);

async function mapLink(a: Args, region: string | undefined): Promise<{ link: string } | { linkNote: string }> {
  if (a.state !== undefined) {
    const state = mapLabState(a.state);
    const refocus = region !== undefined && region !== state.region;
    return { link: await labLink(refocus ? { ...withoutMapView(state), region } : state) };
  }
  if (a.library !== undefined) return { linkNote: 'a seed-only link carries no library of its own; supply a Map Lab state to share an edited draft' };
  if (a.cellSize !== undefined) return { linkNote: "the Map Lab builds at the chain's cell size, so a map at another has no link" };
  return { link: await labLink(stateOf(a.seed, optionalObject(a.params, 'params'), mapExperiments(a.experiments), region === undefined ? {} : { region })) };
}

export async function invokeMapTool(name: string, a: Args): Promise<unknown> {
  if (name === 'map_generate') {
    if (a.state !== undefined) {
      if (['seed', 'experiments', 'library', 'params', 'cellSize'].some(key => a[key] !== undefined)) {
        throw new Error('provide a state or a map recipe');
      }
      const state = mapLabState(a.state);
      a = { ...a, seed: state.seed, params: state.params, library: mapStateLibrary(state) };
      if (a.picture && a.region === undefined) a.region = state.region;
    }
    if (a.picture !== true && (a.region !== undefined || a.includeMap !== undefined)) throw new Error('region and includeMap go with picture: true');
    if (a.region !== undefined && typeof a.region !== 'string') throw new Error('region must be a region id');
    if (a.experiments !== undefined && a.library !== undefined) throw new Error('experiments toggle the bundled library; give library or experiments, not both');
    const params = optionalObject(a.params, 'params');
    const library = a.experiments === undefined ? a.library : experimentLibrary(bundledLibrary(chainParams(params)), mapExperiments(a.experiments));
    const map = generate(a.seed, params, library, a.cellSize === undefined ? undefined : Number(a.cellSize));
    const { defects, metrics } = checkMap(map);
    const saved = () => ({ map: JSON.parse(chainMapToJson(map, { results: a.layoutOnly !== true })) });
    if (a.picture !== true) return { ...saved(), defects, metrics, ...await mapLink(a, undefined) };
    const drawn = picture(map.results, a.region === undefined ? {} : { region: a.region });
    const value = { ...(a.includeMap === true ? saved() : {}), picture: pictureFacts(drawn), defects, metrics, ...await mapLink(a, a.region) };
    return { images: [picturePng(drawn)], value };
  }
  if (name === 'map_validate') return checkMap(readMap(assertObject(a.map, 'map'), a.library), { diagnose: a.diagnose === true });
  if (name === 'map_batch') {
    const count = a.count ?? 20;
    if (a.diagnose === true && Number(count) > MAX_DIAGNOSED_BATCH) throw new Error(`a diagnosed batch takes at most ${MAX_DIAGNOSED_BATCH} maps`);
    return batch(a.seedPrefix ?? 'batch', count, optionalObject(a.params, 'params'), a.library, { diagnose: a.diagnose === true });
  }
  throw new Error(`unknown tool: ${name}`);
}
