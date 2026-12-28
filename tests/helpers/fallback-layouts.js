import { REGION_TYPES, buildRegion } from '../../map/micro/region-types.ts';
import { buildBlockLots } from '../../map/micro/strategies/block.ts';
import { buildRuinShells } from '../../map/micro/strategies/ruins.ts';

/**
 * The layouts a builder keeps for small or broken ground, built on any ground a test chooses: a compound's ring, a
 * block's lots and ruin shells (54.1 to 54.3). `ring` is a compound brief that asks for the ring.
 */
export const ring = brief => ({ ...brief, parameters: { ...brief.parameters, compoundLayout: 'ring' } });
export const buildLots = (brief, observe) => buildRegion(brief, { ...REGION_TYPES, block: buildBlockLots }, observe);
export const buildShells = brief => buildRegion(brief, { ...REGION_TYPES, ruins: buildRuinShells });
