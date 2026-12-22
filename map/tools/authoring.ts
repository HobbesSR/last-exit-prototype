/** Pure authoring operations shared by the labs, CLI and MCP (20.5, 22.8, 53.1). */
import { DEFAULT_CELL_SIZE } from "../engines.ts";
import { PLACEABLES, buildPlaceable } from "../micro/placeables/index.ts";
import { placeableErrors } from "../micro/placeables/placeable.ts";
import type { Placed, Refusal } from "../micro/placeables/placeable.ts";
import { decompositionExample, planExample } from "../micro/decomposition/example.ts";
import { createRegionContext } from "../micro/decomposition/context.ts";
import { exploreDecomposition } from "../micro/decomposition/explore.ts";
import type { ExplorationObjective } from "../micro/decomposition/explore.ts";
import type { RegionContextInput } from "../micro/decomposition/types.ts";
import { validateLabState, stateFragment } from "./tool-state.ts";

export const PLACEABLE_CELL_SIZE = DEFAULT_CELL_SIZE;
export const DECOMPOSITION_OPTIONS = { beamWidth: 8, residualComponentPenalty: 10, piecePenalty: 3 } as const;
export const DECOMPOSITION_TREE_OPTIONS = { objective: "balanced", maxDepth: 2, beamWidth: 4, maxExpansions: 24, alternativeIndex: 0 } as const;
export interface PlaceableState extends Record<string, unknown> {
  tool: "placeable";
  version: 1;
  id: string;
  params: Record<string, unknown>;
  cellSize: number;
  trace: boolean;
}
export interface DecompositionState extends Record<string, unknown> {
  tool: "decomposition";
  version: 1;
  input: RegionContextInput;
  options: { beamWidth: number; residualComponentPenalty: number; piecePenalty: number; [key: string]: unknown };
  mode: "flat" | "tree";
  view: "selected" | "depth" | "candidates" | "cuts";
  shape: "neck" | "ring" | "l" | "rectangle";
  preset: "balanced" | "fewer" | "islands" | "custom";
  selectedId?: string;
  selectedCandidateId?: string;
  tree: { objective: ExplorationObjective; maxDepth: number; beamWidth: number; maxExpansions: number; alternativeIndex: number; selectedId?: string; [key: string]: unknown };
}
function object(raw: unknown, name: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${name} must be an object`);
  return raw as Record<string, unknown>;
}
function integer(value: unknown, min: number, max: number, name: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) throw new Error(`${name} must be an integer from ${min} to ${max}`);
  return value as number;
}
function choice<T extends string>(value: unknown, choices: T[], name: string): T {
  if (!choices.includes(value as T)) throw new Error(`unknown decomposition ${name}`);
  return value as T;
}
export function readPlaceableState(raw: unknown): PlaceableState {
  const value = validateLabState(raw, "placeable");
  const id = value.id ?? Object.keys(PLACEABLES)[0]!;
  if (typeof id !== "string" || !Object.hasOwn(PLACEABLES, id)) throw new Error(`Unknown placeable ${String(id)}.`);
  const cellSize = value.cellSize ?? DEFAULT_CELL_SIZE;
  if (cellSize !== DEFAULT_CELL_SIZE) throw new Error(`the Placeables lab supports cellSize ${DEFAULT_CELL_SIZE}`);
  const trace = value.trace ?? true;
  if (typeof trace !== "boolean") throw new Error("trace must be true or false");
  const params = object(value.params ?? PLACEABLES[id]!.examples[0], "placeable params");
  return structuredClone({ ...value, id, params, cellSize, trace }) as PlaceableState;
}
export function placeableList() {
  return Object.values(PLACEABLES).map(({ id, version, summary, params, examples, picker }) => ({ id, version, summary, params, examples, ...(picker === false ? { picker: false } : {}) }));
}
export type PlaceableResult = Placed<unknown> | Refusal | { errors: string[] };
export function placeableBuild(raw: unknown): PlaceableResult {
  const state = readPlaceableState(raw);
  const errors = placeableErrors(PLACEABLES[state.id]!, state.params);
  if (errors.length) return { errors };
  try { return buildPlaceable(state.id, state.params, state.cellSize); }
  catch (error) { return { errors: [`Defect: ${(error as Error).message}`] }; }
}
export function readDecompositionState(raw: unknown): DecompositionState {
  const value = validateLabState(raw, "decomposition");
  const input = (value.input ?? decompositionExample()) as RegionContextInput;
  createRegionContext(input);
  const options = { ...DECOMPOSITION_OPTIONS, ...(value.options === undefined ? {} : object(value.options, "decomposition options")) };
  integer(options.beamWidth, 1, 32, "beamWidth");
  integer(options.residualComponentPenalty, 0, 300, "residualComponentPenalty");
  integer(options.piecePenalty, 0, 300, "piecePenalty");
  const mode = value.mode ?? "tree";
  if (mode !== "tree" && mode !== "flat") throw new Error("decomposition mode must be tree or flat");
  const view = choice(value.view ?? "selected", ["selected", "depth", "candidates", "cuts"], "view");
  const shape = choice(value.shape ?? "neck", ["neck", "ring", "l", "rectangle"], "shape selector");
  const preset = choice(value.preset ?? "custom", ["balanced", "fewer", "islands", "custom"], "preset");
  const tree: Record<string, unknown> = { ...DECOMPOSITION_TREE_OPTIONS, ...(value.tree === undefined ? {} : object(value.tree, "decomposition tree")) };
  if (!["balanced", "rooms", "preserve"].includes(tree.objective as string)) throw new Error("unknown decomposition objective");
  integer(tree.maxDepth, 1, 3, "maxDepth");
  if (tree.beamWidth !== 4 || tree.maxExpansions !== 24) throw new Error("the Decomposition lab uses tree beamWidth 4 and maxExpansions 24");
  integer(tree.alternativeIndex, 0, Number.MAX_SAFE_INTEGER, "alternativeIndex");
  for (const selected of [value.selectedId, value.selectedCandidateId, tree.selectedId]) if (selected !== undefined && typeof selected !== "string") throw new Error("decomposition selections must be ids");
  return structuredClone({ ...value, tool: "decomposition", input, options, mode, view, shape, preset, tree }) as DecompositionState;
}
export function decomposeRegion(raw: unknown) {
  const state = readDecompositionState(raw);
  return state.mode === "tree" ? exploreDecomposition(state.input, state.tree) : planExample(state.input, state.options);
}
export async function authoringLink(state: PlaceableState | DecompositionState, origin: string) {
  const path = state.tool === "placeable" ? "placeables" : "decomposition";
  return `${origin.replace(/\/+$/, "")}/dev/micro/${path}${await stateFragment(state)}`;
}
