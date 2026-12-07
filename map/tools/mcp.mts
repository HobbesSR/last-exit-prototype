#!/usr/bin/env node
/**
 * The map MCP server (53, "Tools"): bounded stdio tools over the same core as the CLI.
 * It serves maps from the generation chain (51) as wire version 8 JSON.
 */
import readline from 'node:readline';
import { chainMapToJson } from '../macro/src/chain/saving.ts';
import { MAX_BATCH_COUNT, MAX_JSON_BYTES, assertObject, batch, bundledLibrary, chainParams, checkMap, generate, readMap, validateLibrary } from './core.ts';
import { picture, pictureFacts, picturePng } from './picture.ts';

/** The diagnostic takes about a minute a game map, so a call that runs it is kept short. */
const MAX_DIAGNOSED_BATCH = 5;

type Id = string | number | null | undefined;
interface Request {
  jsonrpc?: string;
  id?: string | number;
  method?: string;
  params?: { name?: unknown; arguments?: unknown };
}
type Args = Record<string, unknown>;

const params = { type: 'object', description: 'mode, zoneWidth, zoneHeight, exitCount, contestantCount, hunterCount; omitted ones take the game defaults' };
const library = { type: 'object', description: "a library for the generation chain (version 3); when omitted, the bundled library authored for the params' zone size" };
const diagnose = { type: 'boolean', description: "also run the game's per-region portal check, about a minute a game map" };
const tools = [
  {
    name: 'map_generate',
    description: 'Generate a deterministic map through the generation chain. Returns it in wire form, with its report; with picture, a PNG of the built map or one region and its surroundings, drawn as the Map Lab draws it, with builder loot and container sites.',
    inputSchema: {
      type: 'object', required: ['seed'],
      properties: {
        seed: { type: ['string', 'number'] }, params, library,
        cellSize: { type: 'number', exclusiveMinimum: 0 },
        layoutOnly: { type: 'boolean', description: 'save the Layout alone; reading it rebuilds the regions' },
        picture: { type: 'boolean', description: 'return a PNG of the built map, with its legend and summary; the map itself is left out unless includeMap is true' },
        region: { type: 'string', description: 'with picture: draw this region id and its surroundings, the rest dimmed, and summarize that region alone' },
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

function reply(id: Id, result: unknown): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}
function error(id: Id, code: number, message: string): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })}\n`);
}
/** An image a tool returns beside its JSON (22.8 rule 5). */
interface Image { image: Uint8Array; value: unknown }
const isImage = (value: unknown): value is Image => typeof value === 'object' && value !== null && (value as Image).image instanceof Uint8Array;
function content(value: unknown, isError = false) {
  if (isImage(value)) return { content: [{ type: 'text', text: JSON.stringify(value.value) }, { type: 'image', data: Buffer.from(value.image).toString('base64'), mimeType: 'image/png' }] };
  return { content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) };
}
const optionalObject = (value: unknown, name: string): Args => value === undefined ? {} : assertObject(value, name);

function invoke(name: string, a: Args): unknown {
  if (name === 'map_generate') {
    if (a.picture !== true && (a.region !== undefined || a.includeMap !== undefined)) throw new Error('region and includeMap go with picture: true');
    if (a.region !== undefined && typeof a.region !== 'string') throw new Error('region must be a region id');
    const map = generate(a.seed, optionalObject(a.params, 'params'), a.library, a.cellSize === undefined ? undefined : Number(a.cellSize));
    const { defects, metrics } = checkMap(map);
    const saved = () => ({ map: JSON.parse(chainMapToJson(map, { results: a.layoutOnly !== true })) });
    if (a.picture !== true) return { ...saved(), defects, metrics };
    const drawn = picture(map.results, a.region === undefined ? {} : { region: a.region });
    const value = { ...(a.includeMap === true ? saved() : {}), picture: pictureFacts(drawn), defects, metrics };
    return { image: picturePng(drawn), value } satisfies Image;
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

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line: string) => {
  let request: Request | undefined;
  try {
    if (Buffer.byteLength(line) > MAX_JSON_BYTES) throw new Error('request too large');
    request = JSON.parse(line);
    if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      error(request?.id, -32600, 'Invalid Request');
      return;
    }
    const notification = request.id === undefined;
    if (request.method === 'notifications/initialized') return;
    if (request.method === 'initialize') {
      if (!notification) reply(request.id, {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'last-exit-map', version: '0.2.0' },
      });
      return;
    }
    if (request.method === 'ping') {
      if (!notification) reply(request.id, {});
      return;
    }
    if (request.method === 'tools/list') {
      if (!notification) reply(request.id, { tools });
      return;
    }
    if (request.method === 'tools/call') {
      const p = request.params;
      if (!p || typeof p.name !== 'string' || (p.arguments !== undefined && (!p.arguments || typeof p.arguments !== 'object' || Array.isArray(p.arguments)))) {
        if (!notification) error(request.id, -32602, 'Invalid params');
        return;
      }
      if (!notification) {
        try {
          reply(request.id, content(invoke(p.name, (p.arguments as Args) || {})));
        } catch (e) {
          reply(request.id, content({ error: e instanceof Error ? e.message : String(e) }, true));
        }
      }
      return;
    }
    if (!notification) error(request.id, -32601, 'Method not found');
  } catch (e) {
    // A line too large, or that isn't JSON, has no id to answer, so it is answered with null.
    if (request === undefined) error(null, -32700, e instanceof Error ? e.message : 'Parse error');
    else if (request.id !== undefined) error(request.id, -32602, e instanceof Error ? e.message : 'Invalid Request');
  }
});
