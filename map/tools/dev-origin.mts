import { readFileSync } from 'node:fs';
import process from 'node:process';
import { parseEnv } from 'node:util';
import { mapLabLink } from './lab-state.ts';
import type { MapLabState } from './lab-state.ts';

/** The checkout's `.env.local`, which `npm run dev` loads, so a link names the server this checkout serves. */
const ENV_FILE = new URL('../../.env.local', import.meta.url);

/** `.env.local`'s value for `name`, if the checkout has the file and it sets one. */
function checkoutEnv(name: string): string | undefined {
  try {
    return parseEnv(readFileSync(ENV_FILE, 'utf8'))[name];
  } catch {
    return undefined;
  }
}

/**
 * The game's dev server that serves the Map Lab, for links the CLI and MCP hand out (22.8 rule 3).
 * The same precedence as `npm run dev`, which loads `.env.local` without overriding the environment:
 * `LAST_EXIT_DEV_ORIGIN`, else localhost on `PORT` from the environment or the checkout's
 * `.env.local`, else the server's default, 3100. `PORT=0` picks a free port at start, so it names
 * no origin.
 */
export function devOrigin(): string {
  const origin = process.env.LAST_EXIT_DEV_ORIGIN || checkoutEnv('LAST_EXIT_DEV_ORIGIN');
  if (origin) return origin;
  const port = process.env.PORT || checkoutEnv('PORT');
  return `http://localhost:${port && port !== '0' ? port : 3100}`;
}

/** The link that opens `state` in the Map Lab on the dev server. */
export const labLink = (state: MapLabState): Promise<string> => mapLabLink(state, devOrigin());
