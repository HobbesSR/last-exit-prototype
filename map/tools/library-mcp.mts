/** Chain Library text face. File reads resolve authored module references before previewing. */
import { toolOutput, MAX_INLINE_BYTES } from "../../tools/tool-output.mts";
import { readLibraryFile } from "./library-files.mts";
import { bundledLibrary, chainParams, assertObject, validateLibrary } from "./core.ts";
import { devOrigin } from "./dev-origin.mts";
import { libraryState, readLibraryState, libraryPreview, libraryLink, type LibraryState } from "./library-preview.ts";
import { libraryPicture } from "./library-picture.ts";
import { pictureFacts, picturePng } from "./picture.ts";

// A complete bundled catalogue plus its resolved draft can exceed a megabyte.
const LIBRARY_OUTPUT_LIMIT = 2 * MAX_INLINE_BYTES;
const out = { type: "string", description: "Explicit output file for the complete JSON result" };
const inputs = {
  library: { type: "object", description: "Resolved library JSON, including drafts with validation issues" },
  file: { type: "string", description: "Library JSON/module file, resolving sibling modules" },
  state: { type: "object", description: "Version 1 library state document" },
  params: { type: "object", description: "Bundled library's zone size when no library or state is supplied" },
  section: { enum: ["classes", "tiles", "tileSets", "setPieces", "setPieceClasses"] },
  entry: { type: "string", description: "Entry id, or empty string to summarize all entries in the section" },
  picture: { type: "boolean" }, out,
};
export const LIBRARY_TOOLS = [
  { name: "library_validate", description: "Check a library against the game's region types. Supply exactly one of library and state.",
    inputSchema: { type: "object",
      properties: { out, library: { type: "object" }, state: { type: "object" } } } },
  { name: "library_get", description: "Get a bundled chain library for a zone size. With picture, preview the selected blueprint.",
    inputSchema: { type: "object", properties: inputs } },
  { name: "library_preview",
    description: "Preview an authored library draft or entry with validation issues, tile-local portals, prescription warnings and a text cell grid. Returns a portable Chain Library tab link. A picture adds an inline PNG of the selected tile or set-piece blueprint, using the tab's first member per slot.",
    inputSchema: { type: "object", properties: { ...inputs,
      includeState: { type: "boolean", description: "Include the full editable state alongside the preview link" },
    } } },
];

export function libraryRequestState(a: Record<string, unknown>) {
  const sources = [a.state, a.library, a.file].filter(value => value !== undefined);
  if (sources.length > 1) throw new Error("give one library source: state, library or file");
  if (a.file !== undefined && typeof a.file !== "string") throw new Error("file must be a library filename");
  let source: LibraryState;
  if (a.state !== undefined) source = readLibraryState(a.state);
  else {
    const library = a.file === undefined ? a.library ?? bundledLibrary(chainParams(a.params === undefined ? {} : assertObject(a.params, "params"))) : readLibraryFile(a.file as string);
    source = libraryState(library as Parameters<typeof libraryState>[0]);
  }
  return readLibraryState({ ...source,
    ...(a.section === undefined ? {} : { section: a.section, selectedId: "" }),
    ...(a.entry === undefined ? {} : { selectedId: a.entry }),
  });
}

/** The link already carries the draft. Only repeat the full JSON on request. */
export async function libraryPreviewResult(state: LibraryState, options: Record<string, unknown>, includeState: boolean) {
  const allEntries = options.entry === "" || (options.entry === undefined && options.state === undefined);
  return { ...libraryPreview(state, allEntries), ...(includeState ? { state } : {}), link: await libraryLink(state, devOrigin()) };
}

export async function invokeLibraryTool(name: string, a: Record<string, unknown>): Promise<unknown> {
  if (name === "library_validate") {
    if ((a.library === undefined) === (a.state === undefined)) throw new Error("give exactly one of library and state");
    if (a.state === undefined) return toolOutput(validateLibrary(a.library), a.out);
    const state = libraryRequestState(a);
    return toolOutput({ ...validateLibrary(state.library), link: await libraryLink(state, devOrigin()) }, a.out);
  }
  if (name !== "library_preview" && name !== "library_get") throw new Error(`unknown library tool: ${name}`);
  const state = libraryRequestState(a);
  if (name === "library_get" && a.picture !== true && a.state === undefined) return toolOutput(state.library, a.out, LIBRARY_OUTPUT_LIMIT);
  const value = await libraryPreviewResult(state, a, name === "library_get" || a.includeState === true);
  if (a.picture !== true) return toolOutput(value, a.out, LIBRARY_OUTPUT_LIMIT);
  const drawn = libraryPicture(state);
  return { images: [picturePng(drawn)], value: await toolOutput({ ...value, picture: pictureFacts(drawn) }, a.out, LIBRARY_OUTPUT_LIMIT) };
}
