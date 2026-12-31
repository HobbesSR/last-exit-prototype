import type { LiveRegionParams } from "../../live.ts";

/** The settings that change the server's maps, and the shipped content its rooms play. */
export type ServerExperiments = LiveRegionParams & { contentId: string };

/** What the server gives its rooms: each map setting stated on or off, any style override, and the content set (22.3). */
export async function serverExperiments(): Promise<ServerExperiments> {
  const response = await fetch("/dev/experiments.json");
  if (!response.ok) throw new Error(`the server's experiments can't be read (${response.status})`);
  return response.json();
}
