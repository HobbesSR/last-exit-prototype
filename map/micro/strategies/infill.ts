import { COVER_PIECE } from '../placeables/cover-piece.ts';
import { EXPLOSIVE_BARREL } from '../placeables/explosive-barrel.ts';
import { draw } from '../random.ts';
import { infillPass, type InfillPassOptions } from '../infill-pass.ts';

/*
 * The crate and barrel infill content that several builders share (20.8): thin calls of the
 * SDK's `infillPass` with their piece and visiting order.
 */

/** Area-scaled barrel quota bounded to `[min, max]`, independent of `LOOT_DENSITY`. */
export function areaBarrelCount(cells: number, perBarrel: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(cells / perBarrel)));
}

type Siting = Pick<InfillPassOptions, 'brief' | 'canvas' | 'label' | 'site' | 'accept' | 'drawAt' | 'commitError'>;
type Channels = { infill: number; infillLength: number; infillOffset: number };

/**
 * A canonical post-primary crate pass: unaddressed cells in row order, each taken with `chance`.
 * Siting and any route proof belong to the builder. With `commitError`, a refused commit is a
 * broken siting invariant and throws; without it, the crate is passed over, as on a
 * prospective-parcels coordinator whose live cord refuses it (20.10).
 */
export function infillCrates({ chance, channels, ...siting }: Siting & { chance: number; channels: Channels }): number {
  if (chance <= 0) return 0;
  const { seed, cellSize } = siting.brief;
  return infillPass({ ...siting, order: { kind: 'rows', chance, channel: channels.infill },
    piece: at => COVER_PIECE.build({
      piece: 'crate', turned: false,
      length: draw(seed, at.x, at.y, channels.infillLength),
      offset: draw(seed, at.x, at.y, channels.infillOffset),
    }, cellSize) });
}

/**
 * The post-infill explosive barrel pass (#1847, adopted in #1656; 20.8): up to `maxCount` barrels,
 * at least `minSpacing` cells apart, in seeded cell order. Siting and any route proof belong to
 * the builder, as with `infillCrates`.
 */
export function placeExplosiveBarrels({ channel, maxCount, minSpacing = 4, ...siting }:
  Siting & { channel: number; maxCount: number; minSpacing?: number }): number {
  if (maxCount <= 0) return 0;
  const { cellSize } = siting.brief;
  return infillPass({ ...siting, order: { kind: 'seeded', channel }, maxCount, minSpacing,
    piece: () => EXPLOSIVE_BARREL.build({}, cellSize) });
}
