import { decompositionExample } from "../micro/decomposition/example.ts";
/** Bounded Node faces for pure authoring tools. */
import { labOutput } from "../../tools/lab-preview.mts";
import { devOrigin } from "./dev-origin.mts";
import { placeableList, placeableBuild, readPlaceableState, readDecompositionState, decomposeRegion, authoringLink } from "./authoring.ts";

const state = { type: "object", description: "Version 1 state document shared with the lab" };
const picture = { type: "boolean", description: "Return a PNG of the browser lab preview" };
const out = { type: "string", description: "Explicit JSON output file for a large result" };
export const AUTHORING_TOOLS = [
  { name: "placeable_list", description: "List placeable ids, versions, parameter specifications and examples.", inputSchema: { type: "object", properties: { state, picture, out } } },
  { name: "placeable_build", description: "Build a placeable from the lab's exact input state. Returns elements and demand, or validation errors/refusal, with a lab link.", inputSchema: { type: "object", properties: { state, id: { type: "string" }, params: { type: "object" }, picture, out } } },
  { name: "decompose_region", description: "Allocate or explore a decomposition context through the lab's shared example policy, with a lab link. State selects the flat plan or tree portfolio.", inputSchema: { type: "object", properties: { state, input: { type: "object" }, shape: { enum: ["neck", "ring", "l", "rectangle"] }, options: { type: "object" }, mode: { enum: ["flat", "tree"] }, picture, out } } },
];
export async function invokeAuthoringTool(name: string, a: Record<string, unknown>): Promise<unknown> {
  if (a.state !== undefined && [a.id, a.params, a.input, a.shape, a.options, a.mode].some(v => v !== undefined)) throw new Error("provide a state or authoring inputs");
  if (name === "placeable_list" || name === "placeable_build") {
    const state = readPlaceableState(a.state ?? { tool: "placeable", version: 1, id: a.id, params: a.params });
    const result = name === "placeable_list" ? placeableList() : placeableBuild(state);
    return labOutput({ state, result, link: await authoringLink(state, devOrigin()) }, a);
  }
  if (name === "decompose_region") {
    if (a.input !== undefined && a.shape !== undefined) throw new Error("Choose a custom context or an example shape.");
    const state = readDecompositionState(a.state ?? { tool: "decomposition", version: 1, input: a.input ?? decompositionExample(a.shape as Parameters<typeof decompositionExample>[0]), shape: a.shape, options: a.options, mode: a.mode ?? "flat" });
    return labOutput({ state, result: decomposeRegion(state), link: await authoringLink(state, devOrigin()) }, a);
  }
  throw new Error(`unknown authoring tool: ${name}`);
}
