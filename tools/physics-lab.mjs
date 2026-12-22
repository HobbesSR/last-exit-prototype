#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { saveLabPreview } from './lab-preview.mts';
import { invokePhysicsTool } from './physics-mcp.mjs';

export async function runPhysicsCli(argv) {
  const options = {};
  let png;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const eq = flag.indexOf('=');
    const name = flag.slice(2, eq < 0 ? undefined : eq);
    if (!flag.startsWith('--')) throw new Error(`Unexpected argument ${flag}`);
    const value = eq < 0 ? argv[++i] : flag.slice(eq + 1);
    if (value === undefined) throw new Error(`Missing value for --${name}`);
    if (name === 'state') options.state = JSON.parse(await readFile(value, 'utf8'));
    else if (name === 'scene') options.scene = value;
    else if (name === 'seed') options.seed = Number(value);
    else if (name === 'png') png = value;
    else if (name === 'out') options.out = value;
    else throw new Error(`Unknown option --${name}`);
  }
  const result = await invokePhysicsTool('physics_run', { ...options, picture: !!png });
  return png ? saveLabPreview(result, png) : result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await runPhysicsCli(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
