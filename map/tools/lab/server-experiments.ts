import { mapExperiments, type MapExperiments } from "../lab-state.ts";

/** The region experiments the server that served this page was started with, such as `npm run dev:preview`'s (22.3). */
export async function serverExperiments(): Promise<MapExperiments> {
  const response = await fetch("/dev/experiments.json");
  if (!response.ok) throw new Error(`the server's experiments can't be read (${response.status})`);
  return mapExperiments(await response.json());
}
