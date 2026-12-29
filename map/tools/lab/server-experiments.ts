import type { LiveRegionParams } from "../../live.ts";
import { mapExperiments, type MapExperiments } from "../lab-state.ts";

/** The settings that change the server's bundled library, including any style override (22.3). */
export async function serverExperiments(): Promise<MapExperiments & Pick<LiveRegionParams, "buildingStyles">> {
  const response = await fetch("/dev/experiments.json");
  if (!response.ok) throw new Error(`the server's experiments can't be read (${response.status})`);
  const { buildingStyles, ...toggles } = await response.json();
  return { ...mapExperiments(toggles), ...(buildingStyles && { buildingStyles }) };
}
