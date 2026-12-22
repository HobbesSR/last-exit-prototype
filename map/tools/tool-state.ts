import { jsonFragment, jsonFromFragment } from "../micro/brief-link.ts";

/** Tool documents travel independently of the saved-map and replay formats. */
export type ToolState = { tool: string; version: 1; [field: string]: unknown };

export function validateLabState(value: unknown, tool?: string): ToolState {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a lab state object");
  const state = value as Record<string, unknown>;
  if (typeof state.tool !== "string" || !state.tool || (tool && state.tool !== tool)) {
    throw new Error(`Expected a ${tool ?? "named tool"} state, received ${JSON.stringify(state.tool)}`);
  }
  if (state.version !== 1) throw new Error(`Unsupported ${state.tool} state version ${JSON.stringify(state.version)} (expected 1)`);
  return state as ToolState;
}

export function stateFragment(state: unknown): Promise<string> {
  return jsonFragment("state", validateLabState(state));
}

export function stateFromFragment(fragment: string): Promise<ToolState | null>;
export function stateFromFragment<T extends ToolState>(fragment: string, read: (value: unknown) => T): Promise<T | null>;
export async function stateFromFragment(fragment: string, read = validateLabState): Promise<ToolState | null> {
  if (!fragment.replace(/^#/, "").startsWith("state=")) return null;
  return read(await jsonFromFragment("state", fragment));
}
