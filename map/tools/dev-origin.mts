import process from 'node:process';
import { mapLabLink } from './lab-state.ts';
import type { MapLabState } from './lab-state.ts';

/**
 * The game's dev server that serves the Map Lab, for links the CLI and MCP hand out (22.8 rule 3):
 * `LAST_EXIT_DEV_ORIGIN` when set, else localhost on the worktree's `PORT` (its `.env.local`),
 * else the server's default, 3100. `PORT=0` picks a free port at start, so it names no origin.
 */
export function devOrigin(): string {
  if (process.env.LAST_EXIT_DEV_ORIGIN) return process.env.LAST_EXIT_DEV_ORIGIN;
  const port = process.env.PORT;
  return `http://localhost:${port && port !== '0' ? port : 3100}`;
}

/** The link that opens `state` in the Map Lab on the dev server. */
export const labLink = (state: MapLabState): Promise<string> => mapLabLink(state, devOrigin());
