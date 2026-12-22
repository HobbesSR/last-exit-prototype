import { hex, classColour } from "./drawing.ts";
/** Pure Chain Library authoring derivations shared by the lab and text tools (22.8, 53.1). */
import { CHAIN_TILE_SIZE, validateLibrary } from "../macro/src/chain/library.ts";
import type { ChainLibrary, ChainTileDesign } from "../macro/src/chain/library.ts";
import { orientDesign } from "../macro/src/chain/declared-grid.ts";
import { regions } from "../macro/src/chain/regions.ts";
import type { Orientation, ResolvedLayout } from "../macro/src/chain/types.ts";
import { renderableDraft } from "./lab/draft-safety.ts";
import { stateFragment } from "./tool-state.ts";

export const LIBRARY_SECTIONS = ["classes", "tiles", "tileSets", "setPieces", "setPieceClasses"] as const;
export type LibrarySection = typeof LIBRARY_SECTIONS[number];
export interface LibraryState extends Record<string, unknown> {
  tool: "library";
  version: 1;
  library: ChainLibrary;
  section: LibrarySection;
  selectedId: string;
}
export function readLibraryState(raw: unknown): LibraryState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("a library state must be an object");
  const value = raw as Record<string, unknown>;
  if (value.tool !== "library") throw new Error('a library state requires tool "library"');
  if (value.version !== 1) throw new Error(`unsupported library state version ${String(value.version)}`);
  if (!renderableDraft(value.library)) throw new Error("library state draft is unsafe to edit");
  const section = value.section ?? "tiles";
  if (!LIBRARY_SECTIONS.includes(section as LibrarySection)) throw new Error(`unknown library section ${String(section)}`);
  const ids = section === "classes" ? Object.keys(value.library.cellClasses) : value.library[section as Exclude<LibrarySection, "classes">].map(e => e.id);
  const selectedId = value.selectedId === "" || value.selectedId === undefined ? ids[0] ?? "" : value.selectedId;
  if (typeof selectedId !== "string" || (selectedId !== "" && !ids.includes(selectedId))) throw new Error(`unknown library entry ${String(selectedId)}`);
  return structuredClone({ ...value, tool: "library", version: 1, section, selectedId }) as LibraryState;
}
export function libraryState(library: ChainLibrary, selection: { section?: LibrarySection; selectedId?: string } = {}): LibraryState {
  return readLibraryState({ tool: "library", version: 1, library, ...selection });
}
export const libraryFragment = (state: LibraryState): Promise<string> => stateFragment(readLibraryState(state));
export async function libraryLink(state: LibraryState, origin: string): Promise<string> {
  return `${origin.replace(/\/+$/, "")}/dev/map${await libraryFragment(state)}`;
}
export const classColor = (name: string): string => hex(classColour(name));
export const tileCells = (tile: ChainTileDesign): string[] => orientDesign(tile, 0).cells;
export function tilePreview(tile: ChainTileDesign) {
  const design = orientDesign(tile, 0);
  const cells = design.cells.map((id) => (id === "any" ? "open" : id));
  const segments: ResolvedLayout["segments"] = {};
  const sameClass: string[] = [],
    perimeter: string[] = [];
  for (const [key, prescription] of design.segments) {
    if (prescription.passability !== "passable" && prescription.passability !== "any") continue;
    const [axis, coord] = key.split(":");
    const [x, y] = coord!.split(",").map(Number);
    const edge =
      axis === "v"
        ? x === 0 || x === CHAIN_TILE_SIZE
        : y === 0 || y === CHAIN_TILE_SIZE;
    if (edge) {
      perimeter.push(key);
      continue;
    }
    const first =
      axis === "v"
        ? cells[y! * CHAIN_TILE_SIZE + x! - 1]
        : cells[(y! - 1) * CHAIN_TILE_SIZE + x!];
    const second = cells[y! * CHAIN_TILE_SIZE + x!];
    if (first === second) sameClass.push(key);
    segments[key] = {
      guarantee: "guaranteed",
      stated: [prescription.passability, prescription.passability],
    };
  }
  const resolved = {
    width: CHAIN_TILE_SIZE,
    height: CHAIN_TILE_SIZE,
    cells,
    segments,
  } as ResolvedLayout;
  const found = regions(resolved, "chain-author-preview");
  const warnings = [
    ...sameClass.map(
      (key) =>
        `${key}: passable prescription has the same region class on both sides; it forms no external portal, but the internal guarantee still requires a clear margin.`,
    ),
    ...perimeter.map(
      (key) =>
        `${key}: perimeter passability is provisional; adjacent tile and full layout determine its portal.`,
    ),
  ];
  return { cells: design.cells, portals: found.portals, warnings };
}

export function entrySummary(library: ChainLibrary, section: LibrarySection, id: string): string {
  if (section === "classes") {
    const type = library.cellClasses[id]?.regionType ?? "";
    return type === id ? "" : type;
  }
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  if (section === "tileSets") return count(library.tileSets.find(e => e.id === id)?.members.length ?? 0, "tile");
  if (section === "setPieces") return count(library.setPieces.find(e => e.id === id)?.tiles.length ?? 0, "slot");
  if (section === "setPieceClasses") {
    const group = library.setPieceClasses.find(e => e.id === id);
    return [group?.placementRule, typeof group?.quota === "number" ? `\u00d7${group.quota}` : ""].filter(Boolean).join(" ");
  }
  return "";
}

/** Bound quarter turns before orientDesign, including unfinished drafts with large angles. */
export function blueprintOrientation(value = 0): Orientation {
  const orientation = ((value % 360) + 360) % 360;
  if (![0, 90, 180, 270].includes(orientation)) throw new Error(`blueprint orientation ${value} must be a quarter turn`);
  return orientation as Orientation;
}
/** The blueprint uses the first member of each slot's set, as the authoring tab does. */
export function setPieceSlots(library: ChainLibrary, id: string) {
  const piece = library.setPieces.find(p => p.id === id);
  if (!piece) throw new Error(`unknown set piece ${id}`);
  return piece.tiles.map(slot => {
    const set = library.tileSets.find(s => s.id === slot.tileSetId);
    const tile = library.tiles.find(t => t.id === set?.members[0]);
    const orientation = ((slot.orientation ?? 0) % 360 + 360) % 360;
    return {
      ...slot,
      memberId: tile?.id,
      members: set?.members ?? [],
      cells: tile && [0, 90, 180, 270].includes(orientation) ? orientDesign(tile, orientation as Orientation).cells : [],
    };
  });
}

export function libraryPreview(raw: unknown, allEntries = false) {
  const state = readLibraryState(raw);
  const { library, section, selectedId } = state;
  const validation = validateLibrary(library, new Set(Object.values(library.cellClasses).map(c => c.regionType)));
  const prefixes = { classes: "cell class", tiles: "tile", tileSets: "tile set", setPieces: "set piece", setPieceClasses: "set piece class" };
  const ids = selectedId && !allEntries ? [selectedId] : section === "classes" ? Object.keys(library.cellClasses) : library[section].map(e => e.id);
  const entries = ids.map(id => {
    const base = { id, summary: entrySummary(library, section, id), issues: validation.errors.filter(e => e.startsWith(`${prefixes[section]} ${id}:`)) };
    if (section === "tiles") {
      try {
        const preview = tilePreview(library.tiles.find(t => t.id === id)!);
        const grid = Array.from({ length: CHAIN_TILE_SIZE }, (_, y) => preview.cells.slice(y * CHAIN_TILE_SIZE, (y + 1) * CHAIN_TILE_SIZE));
        return { ...base, ...preview, grid, textGrid: grid.map(row => row.join(" ")).join("\n") };
      } catch (error) { return { ...base, error: String(error) }; }
    }
    if (section === "setPieces") return { ...base, slots: setPieceSlots(library, id) };
    return base;
  });
  return { tool: "library", version: 1, name: library.name, section, selectedId, validation, entries };
}
