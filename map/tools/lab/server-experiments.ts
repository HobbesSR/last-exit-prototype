import type { LiveRegionParams } from "../../live.ts";

/** The settings that change the server's maps, each stated on or off, with any style override (22.3). */
export async function serverExperiments(): Promise<LiveRegionParams> {
  const response = await fetch("/dev/experiments.json");
  if (!response.ok) throw new Error(`the server's experiments can't be read (${response.status})`);
  return response.json();
}
