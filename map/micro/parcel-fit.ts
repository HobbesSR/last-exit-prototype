import type { SpareParcel } from './spare-ground.ts';

/** Dimensions in cells, independent of rotation. Parent order settles equal fits. */
export interface ParcelFit {
  type: string;
  minimum: readonly [short: number, long: number];
  preferred: readonly [short: number, long: number];
  maximum?: readonly [short: number, long: number];
}

/** Rank only the neighbors the parent has chosen. Penalize both wasted and missing span. */
export function rankParcelFits<T extends ParcelFit>(box: SpareParcel['box'], choices: readonly T[]): T[] {
  const short = Math.min(box.w, box.h), long = Math.max(box.w, box.h);
  const fit = (span: number, target: number) => Math.min(span, target) / Math.max(span, target);
  const score = (choice: T) => fit(short, choice.preferred[0]) * fit(long, choice.preferred[1]);
  return choices.filter(({ minimum, maximum }) =>
    short >= minimum[0] && long >= minimum[1] && (!maximum || short <= maximum[0] && long <= maximum[1])
  ).sort((a, b) => score(b) - score(a));
}
