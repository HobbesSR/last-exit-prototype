import { toolOutput } from './tool-output.mts';
import { artRequestState, executeArtCommand } from '../public/art-tools.js';
import { devOrigin } from '../map/tools/dev-origin.mts';

const state = { type: 'object', description: 'Version 1 art state document' };
const common = { state, out: { type: 'string', description: 'Explicit JSON output file' }, theme: { type: 'string' }, overrides: { type: 'object' }, lighting: { type: 'boolean' }, wear: { type: 'boolean' } };
const color = { type: ['string', 'integer'], description: 'Hex, swatch name, nested mix(a,b,t), or 24-bit integer' };
export const ART_TOOLS = [
  { name: 'art_themes', description: 'List appearance themes, role colors, swatches and defaults.', inputSchema: { type: 'object', properties: common } },
  { name: 'art_contrast', description: 'Sampled-color contrast and readability tier assessment. Rendered evidence comes from art_capture.', inputSchema: { type: 'object', properties: { ...common, fill: color, substrate: color, stroke: color, substrateRole: { type: 'string' }, tier: { enum: [1, 2, 3] }, role: { type: 'string' }, fields: { type: 'array' }, point: { type: 'object' } }, required: ['fill'] } },
  { name: 'art_matrix', description: 'Bounded theme by field by substrate by subject screening sweep, failures first.', inputSchema: { type: 'object', properties: { ...common, themes: { type: 'array' }, fields: { type: 'array' }, substrates: { type: 'array' }, subjects: { type: 'array' } } } },
  { name: 'art_resolve', description: 'Resolve building, obstacle, ground or kit appearance to fills, edges and marks.', inputSchema: { type: 'object', properties: { ...common, kind: { enum: ['building', 'obstacle', 'ground'] }, descriptor: { type: 'object' }, appearance: { type: 'object' }, kit: { type: 'string' }, tier: { type: 'string' }, seed: { type: 'integer' } } } },
  { name: 'art_capture', description: 'Render an art state with the production renderer and return PNG images and provenance.', inputSchema: { type: 'object', properties: { ...common, scene: { type: 'string' }, kit: { type: 'string' }, seed: { type: 'integer' }, tier: { type: 'string' }, zooms: { type: 'array', minItems: 1, maxItems: 8 }, viewport: { type: 'object' }, dpr: { type: 'number' }, out: { type: 'string' } } } },
];

export async function invokeArtTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  if (!ART_TOOLS.some(tool => tool.name === name)) throw new Error(`Unknown art tool ${name}`);
  if (name === 'art_capture') {
    const { captureArt } = await import('./art-capture.mjs');
    return captureArt({ ...args, state: artRequestState(args) });
  }
  return toolOutput(await executeArtCommand(name.slice(4), args, { origin: devOrigin() }), args.out);
}
