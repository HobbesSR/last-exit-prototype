import type { ToolState } from '../map/tools/tool-state.ts';

export const MAX_ART_ROWS: number;
export const ART_SCREENING: string;
export interface ArtToolResponse {
  screening: string;
  state: ToolState;
  result: unknown;
  link: string;
}
export function artRequestState(args?: Record<string, unknown>): ToolState;
export function artLink(state: unknown, origin?: string): Promise<string>;
export function executeArtCommand(command: string, args?: Record<string, unknown>, options?: { origin?: string }): Promise<ArtToolResponse>;
