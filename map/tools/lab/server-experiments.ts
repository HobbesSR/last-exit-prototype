import type { LiveRegionParams } from "../../live.ts";
import { mapExperiments, type MapExperiments } from "../lab-state.ts";

/** The settings that change the server's maps, including any style override and the arena's edge (22.3). */
export async function serverExperiments(): Promise<MapExperiments & Pick<LiveRegionParams, "buildingStyles" | "arenaEdge">> {
  const response = await fetch("/dev/experiments.json");
  if (!response.ok) throw new Error(`the server's experiments can't be read (${response.status})`);
  const { buildingStyles, arenaEdge, ...toggles } = await response.json();
  return { ...mapExperiments(toggles), ...(buildingStyles && { buildingStyles }), ...(arenaEdge && { arenaEdge }) };
}
