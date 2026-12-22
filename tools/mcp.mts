#!/usr/bin/env node
/** One stdio JSON-RPC 2.0 transport. Domain modules own their schemas and operations (22.8). */
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { MAX_JSON_BYTES } from '../map/tools/core.ts';
import { MAP_TOOLS, invokeMapTool } from '../map/tools/map-mcp.mts';
import { ART_TOOLS, invokeArtTool } from './art-mcp.mts';
import { PHYSICS_TOOLS, invokePhysicsTool } from './physics-mcp.mjs';
import { AUTHORING_TOOLS, invokeAuthoringTool } from '../map/tools/authoring-mcp.mts';
import { LIBRARY_TOOLS, invokeLibraryTool } from '../map/tools/library-mcp.mts';
import { REGION_TOOLS, invokeRegionTool } from '../map/tools/region-mcp.mts';
import { WORKSHOP_TOOLS, WorkshopToolRegistry } from '../map/tools/workshop/mcp-tools.mts';

type Id = string | number | null | undefined;
interface Request {
  jsonrpc?: string;
  id?: string | number;
  method?: string;
  params?: { name?: unknown; arguments?: unknown };
}
type Args = Record<string, unknown>;

// Retain the original six discovery positions for existing map clients.
const tools = [
  MAP_TOOLS[0], REGION_TOOLS[0], MAP_TOOLS[1], LIBRARY_TOOLS[0], MAP_TOOLS[2], LIBRARY_TOOLS[1],
  ...REGION_TOOLS.slice(1), ...LIBRARY_TOOLS.slice(2), ...AUTHORING_TOOLS, ...ART_TOOLS, ...PHYSICS_TOOLS, ...WORKSHOP_TOOLS,
];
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
async function invoke(name: string, a: Args): Promise<unknown> {
  if (ART_TOOLS.some(tool => tool.name === name)) return invokeArtTool(name, a);
  if (PHYSICS_TOOLS.some(tool => tool.name === name)) return invokePhysicsTool(name, a);
  if (AUTHORING_TOOLS.some(tool => tool.name === name)) return invokeAuthoringTool(name, a);
  if (workshop.has(name)) return workshop.invoke(name, a);
  if (REGION_TOOLS.some(tool => tool.name === name)) return invokeRegionTool(name, a);
  if (LIBRARY_TOOLS.some(tool => tool.name === name)) return invokeLibraryTool(name, a);
  return invokeMapTool(name, a);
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
