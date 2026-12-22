#!/usr/bin/env node
/**
 * Unified Last Exit MCP server (22.8 rule 7, #775, #1977):
 * registers map domain tools (`map_*`, `library_*`, `region_build`) and
 * Region Workshop tools (`workshop_*`) over one stdio JSON-RPC 2.0 server.
 */
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chainMapToJson } from '../map/macro/src/chain/saving.ts';
import { MAX_BATCH_COUNT, MAX_JSON_BYTES, assertObject, batch, bundledLibrary, chainParams, checkMap, generate, readMap, validateLibrary } from '../map/tools/core.ts';
import { picture, pictureFacts, picturePng } from '../map/tools/picture.ts';
import { experimentLibrary, mapExperiments, stateOf } from '../map/tools/lab-state.ts';
import { labLink } from '../map/tools/dev-origin.mts';
import { MAX_REGION_COUNT, regionBuild } from '../map/tools/region-build.ts';
import type { RegionBuildRequest } from '../map/tools/region-build.ts';
import { REGION_SHAPES } from '../map/micro/region-examples.ts';
import { WORKSHOP_TOOLS, WorkshopToolRegistry } from '../map/tools/workshop/mcp-tools.mts';

/** The diagnostic takes about a minute a game map, so a call that runs it is kept short. */
const MAX_DIAGNOSED_BATCH = 5;
/** region_build returns its pictures inline, so a pictured call is kept short. */
const MAX_PICTURED_REGION_COUNT = 8;

type Id = string | number | null | undefined;
interface Request {
  jsonrpc?: string;
  id?: string | number;
  method?: string;
  params?: { name?: unknown; arguments?: unknown };
}
type Args = Record<string, unknown>;

const params = { type: 'object', description: 'mode, zoneWidth, zoneHeight, exitCount, contestantCount, hunterCount, starterToolCount (starter tools sited near the first spawn, #1659; omitted asks for none); omitted ones take the game defaults' };
const library = { type: 'object', description: "a library for the generation chain (version 3); when omitted, the bundled library authored for the params' zone size" };
const diagnose = { type: 'boolean', description: "also run the game's per-region portal check, about a minute a game map" };
const experiments = {
  type: 'object',
  description: "the Map Lab World tab's experiment toggles, each off when omitted: skeleton (kruskal, wilson or prim), skeletonExtraOpen (0, 0.15 or 0.3; 0.15 with a skeleton), shipyardFences (all or strong)",
};

const mapTools = [
  {
    name: 'map_generate',
    description: 'Generate a deterministic map through the generation chain. Returns it in wire form, with its report and a link that opens it in the Map Lab; with picture, a PNG of the built map or one region and its surroundings, drawn as the Map Lab draws it, with builder loot and container sites.',
    inputSchema: {
      type: 'object', required: ['seed'],
      properties: {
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
    name: 'region_build',
    description: `Build one region type over consecutive seeds, as a builder would be checked: each run's manifest, portal check, element count and core element and loot sites by kind; with picture, a PNG of each run (${MAX_PICTURED_REGION_COUNT} at most), drawn as the Map Lab draws it. The brief is exactly one of: type, a synthetic example of shape, width x height; brief, one of your own; or map with region, a region of a generated map, drawn among its neighbours, with a link that opens it in the Map Lab.`,
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', description: 'a region type, built on a synthetic example brief' },
        shape: { enum: REGION_SHAPES.map((s) => s.id), description: 'with type: the example shape, rectangle when omitted' },
        width: { type: 'integer', minimum: 8, maximum: 48, description: 'with type: cells across, 24 when omitted' },
        height: { type: 'integer', minimum: 8, maximum: 48, description: 'with type: cells down, 18 when omitted' },
        brief: { type: 'object', description: 'a region brief, as the micro lab or the Map Lab saves one' },
        map: { type: 'object', description: 'a map to take the region from: { seed, params?, experiments? }, as map_generate takes them', properties: { seed: { type: ['string', 'number'] }, params, experiments }, required: ['seed'] },
        region: { type: 'string', description: "with map: the region id, as map_generate's picture or the Map Lab names it" },
        seed: { type: 'integer', description: "the first seed built; the example's 4217, or the brief's own, when omitted" },
        count: { type: 'integer', minimum: 1, maximum: MAX_REGION_COUNT, description: 'consecutive seeds to build, 1 when omitted' },
        parameters: { type: 'object', description: "brief parameters laid over the brief's own, such as a brief-level experiment's switch" },
        picture: { type: 'boolean', description: 'also return a PNG of each run' },
      },
    },
  },
  {
    name: 'map_validate',
    description: 'Read a saved map from the generation chain with the library it was made from, and report its defects.',
    inputSchema: { type: 'object', required: ['map'], properties: { map: { type: 'object' }, library, diagnose } },
  },
  {
    name: 'library_validate',
    description: 'Validate a library for the generation chain against the game\'s region types.',
    inputSchema: { type: 'object', required: ['library'], properties: { library: { type: 'object' } } },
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
  {
    name: 'library_get',
    description: "Get the generation chain's bundled library for a zone size: 12 x 6 when params are omitted.",
    inputSchema: { type: 'object', properties: { params } },
  },
];

const tools = [...mapTools, ...WORKSHOP_TOOLS];
const workshop = new WorkshopToolRegistry();

function writeLine(payload: unknown): Promise<void> {
  return new Promise((resolve) => {
    process.stdout.write(`${JSON.stringify(payload)}\n`, () => resolve());
  });
}
function reply(id: Id, result: unknown): Promise<void> {
  return writeLine({ jsonrpc: '2.0', id, result });
}
function error(id: Id, code: number, message: string): Promise<void> {
  return writeLine({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
}
/** Images a tool returns beside its JSON (22.8 rule 5). */
interface Images { images: Uint8Array[]; value: unknown }
const hasImages = (value: unknown): value is Images => typeof value === 'object' && value !== null && Array.isArray((value as Images).images);
function content(value: unknown, isError = false) {
  if (hasImages(value)) return {
    content: [{ type: 'text', text: JSON.stringify(value.value) }, ...value.images.map((image) => ({ type: 'image', data: Buffer.from(image).toString('base64'), mimeType: 'image/png' }))],
  };
  return { content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) };
}
const optionalObject = (value: unknown, name: string): Args => value === undefined ? {} : assertObject(value, name);

async function mapLink(a: Args, region: string | undefined): Promise<{ link: string } | { linkNote: string }> {
  if (a.library !== undefined) return { linkNote: 'the Map Lab link carries no library of its own, so a map from one has no link' };
  if (a.cellSize !== undefined) return { linkNote: "the Map Lab builds at the chain's cell size, so a map at another has no link" };
  return { link: await labLink(stateOf(a.seed, optionalObject(a.params, 'params'), mapExperiments(a.experiments), region === undefined ? {} : { region })) };
}

async function invoke(name: string, a: Args): Promise<unknown> {
  if (workshop.has(name)) return workshop.invoke(name, a);
  if (name === 'map_generate') {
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
    return { images: [picturePng(drawn)], value } satisfies Images;
  }
  if (name === 'region_build') {
    if (a.picture === true && Number(a.count ?? 1) > MAX_PICTURED_REGION_COUNT) throw new Error(`a pictured region_build takes at most ${MAX_PICTURED_REGION_COUNT} seeds`);
    const { pictures, state, ...result } = regionBuild(a as RegionBuildRequest);
    const value = { ...result, ...(state ? { link: await labLink(state) } : {}) };
    return a.picture === true ? { images: pictures, value } satisfies Images : value;
  }
  if (name === 'map_validate') return checkMap(readMap(assertObject(a.map, 'map'), a.library), { diagnose: a.diagnose === true });
  if (name === 'library_validate') return validateLibrary(a.library);
  if (name === 'library_get') return bundledLibrary(chainParams(optionalObject(a.params, 'params')));
  if (name === 'map_batch') {
    const count = a.count ?? 20;
    if (a.diagnose === true && Number(count) > MAX_DIAGNOSED_BATCH) throw new Error(`a diagnosed batch takes at most ${MAX_DIAGNOSED_BATCH} maps`);
    return batch(a.seedPrefix ?? 'batch', count, optionalObject(a.params, 'params'), a.library, { diagnose: a.diagnose === true });
  }
  throw new Error(`unknown tool: ${name}`);
}

export function startMcpServer(): void {
  let queue: Promise<void> = Promise.resolve();
  let closed = false;
  const onSignal = () => {
    void workshop.closeAll().finally(() => process.exit(0));
  };
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('close', () => {
    queue = queue.then(async () => {
      if (closed) return;
      closed = true;
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      await workshop.closeAll();
      // Do not call process.exit(): let Node drain queued stdout writes naturally.
    });
  });
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  rl.on('line', (line: string) => {
    queue = queue.then(async () => {
      let request: Request | undefined;
      try {
        if (Buffer.byteLength(line) > MAX_JSON_BYTES) throw new Error('request too large');
        request = JSON.parse(line);
        if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
          await error(request?.id, -32600, 'Invalid Request');
          return;
        }
        const notification = request.id === undefined;
        if (request.method === 'notifications/initialized') return;
        if (request.method === 'initialize') {
          if (!notification) await reply(request.id, {
            protocolVersion: '2025-03-26',
            capabilities: { tools: {} },
            serverInfo: { name: 'last-exit-tools', version: '0.3.0' },
          });
          return;
        }
        if (request.method === 'ping') {
          if (!notification) await reply(request.id, {});
          return;
        }
        if (request.method === 'tools/list') {
          if (!notification) await reply(request.id, { tools });
          return;
        }
        if (request.method === 'tools/call') {
          const p = request.params;
          if (!p || typeof p.name !== 'string' || (p.arguments !== undefined && (!p.arguments || typeof p.arguments !== 'object' || Array.isArray(p.arguments)))) {
            if (!notification) await error(request.id, -32602, 'Invalid params');
            return;
          }
          if (!notification) {
            const id = request.id;
            try {
              const value = await invoke(p.name, (p.arguments as Args) || {});
              await reply(id, content(value));
            } catch (e) {
              await reply(id, content({ error: e instanceof Error ? e.message : String(e) }, true));
            }
          }
          return;
        }
        if (!notification) await error(request.id, -32601, 'Method not found');
      } catch (e) {
        if (request === undefined) await error(null, -32700, e instanceof Error ? e.message : 'Parse error');
        else if (request.id !== undefined) await error(request.id, -32602, e instanceof Error ? e.message : 'Invalid Request');
      }
    });
  });
}

// Run when invoked directly as a script.
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  startMcpServer();
}
