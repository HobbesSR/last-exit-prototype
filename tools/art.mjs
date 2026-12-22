#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { invokeArtTool } from './art-mcp.mts';

const usage = 'Usage: node tools/art.mjs themes|contrast|matrix|resolve|capture [--state=FILE] [--args=JSON] [--out=FILE] [--fill=EXPR --substrate=EXPR --stroke=EXPR --tier=2 --theme=NAME]';
export async function runArtCli(argv) {
  const [command, ...flags] = argv;
  if (command === '--help' || command === '-h') return { help: usage };
  if (!['themes', 'contrast', 'matrix', 'resolve', 'capture'].includes(command)) throw new Error(usage);
  const options = {};
  const json = new Set(['descriptor', 'appearance', 'overrides', 'fields', 'point', 'subjects', 'substrates', 'themes', 'zooms', 'viewport']);
  const numeric = new Set(['tier', 'seed', 'dpr']);
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (!flag.startsWith('--')) throw new Error(`Unexpected argument ${flag}`);
    const eq = flag.indexOf('='), name = flag.slice(2, eq < 0 ? undefined : eq);
    const value = eq < 0 ? flags[++i] : flag.slice(eq + 1);
    if (value === undefined) throw new Error(`Missing value for --${name}`);
    if (name === 'state') options.state = JSON.parse(await readFile(value, 'utf8'));
    else if (name === 'args') {
      const args = JSON.parse(value);
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('--args must be a JSON object');
      Object.assign(options, args);
    }
    else if (name === 'out') options.out = value;
    else if (json.has(name)) options[name] = JSON.parse(value);
    else if (numeric.has(name)) options[name] = name === 'tier' && (command === 'resolve' || command === 'capture') ? value : Number(value);
    else if (['scene', 'theme', 'fill', 'substrate', 'stroke', 'substrateRole', 'role', 'kind', 'kit', 'a', 'b'].includes(name)) options[name] = value;
    else if (['lighting', 'wear'].includes(name) && ['true', 'false', '0', '1'].includes(value)) options[name] = value === 'true' || value === '1';
    else throw new Error(`Unknown option --${name}`);
  }
  const result = await invokeArtTool(`art_${command}`, options);
  return result.value ?? result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await runArtCli(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
