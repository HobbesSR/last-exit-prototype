#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { invokeArtTool } from './art-mcp.mts';
import { options } from './options.mjs';

const usage = 'Usage: node tools/art.mjs themes|contrast|matrix|resolve|capture [--state=FILE] [--args=JSON] [--out=FILE] [--fill=EXPR --substrate=EXPR --stroke=EXPR --tier=2 --theme=NAME]';
export async function runArtCli(argv) {
  const [command, ...flags] = argv;
  if (command === '--help' || command === '-h') return { help: usage };
  if (!['themes', 'contrast', 'matrix', 'resolve', 'capture'].includes(command)) throw new Error(usage);
  let request = {};
  const json = new Set(['descriptor', 'appearance', 'overrides', 'fields', 'point', 'subjects', 'substrates', 'themes', 'zooms', 'viewport']);
  const names = ['state', 'args', 'out', 'scene', 'theme', 'fill', 'substrate', 'stroke', 'substrate-role', 'role',
    'kind', 'kit', 'a', 'b', 'lighting', 'wear', 'tier', 'seed', 'dpr', ...json];
  const args = options(flags, names, flag => `Unknown or invalid option ${flag}. ${usage}`, { unique: true });
  for (const [name, value] of args) {
    if (name === 'state') request.state = JSON.parse(await readFile(value, 'utf8'));
    else if (name === 'args') {
      const input = JSON.parse(value);
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('--args must be a JSON object');
      request = { ...request, ...input };
    } else if (json.has(name)) request[name] = JSON.parse(value);
    else if (name === 'substrate-role') request.substrateRole = value;
    else if (name === 'seed' || name === 'dpr' || (name === 'tier' && command === 'contrast')) request[name] = Number(value);
    else if (name === 'lighting' || name === 'wear') {
      if (!['true', 'false', '0', '1'].includes(value)) throw new Error(`--${name} expects true, false, 0 or 1`);
      request[name] = value === 'true' || value === '1';
    } else request[name] = value;
  }
  const result = await invokeArtTool(`art_${command}`, request);
  return result.value ?? result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await runArtCli(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
