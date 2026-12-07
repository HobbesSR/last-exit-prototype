/** Caller overrides for macro's default game parameters (51.3). */
import { DEFAULT_CHAIN_PARAMS } from './placement.ts';
import type { ChainParams } from './types.ts';

function assertParamsObject(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('params must be an object');
}

type NumericParam = Exclude<keyof ChainParams, 'mode'>;
const INTEGRAL: readonly NumericParam[] = ['zoneWidth', 'zoneHeight', 'exitCount', 'contestantCount', 'hunterCount', 'starterToolCount'];
/** Shorter names the CLI has always taken. */
const ALIASES: Record<string, NumericParam> = { exits: 'exitCount', contestants: 'contestantCount', hunters: 'hunterCount', starterTools: 'starterToolCount' };

/**
 * The value each optional param means when absent: its off value. An opt-in param is absent from
 * every recipe made before it, so a reader that compares recipes compares {@link paramValue}s,
 * and absent and off are the same recipe (#1678).
 */
const OFF: Partial<Record<keyof ChainParams, ChainParams[keyof ChainParams]>> = { starterToolCount: 0 };
/** A param as stated, or its off value when it is optional and absent. */
export const paramValue = (params: Partial<ChainParams>, key: keyof ChainParams): ChainParams[keyof ChainParams] =>
  params[key] ?? OFF[key];
/** The params without any optional param stated at its off value, so two recipes that mean the same compare equal whole. */
export function withoutOffParams<P extends Partial<ChainParams>>(params: P): P {
  const kept = { ...params };
  for (const key of Object.keys(OFF) as (keyof ChainParams)[]) if (kept[key] === OFF[key]) delete kept[key];
  return kept;
}

/** Defaults with caller overrides, rejecting values placement cannot take. */
export function chainParams(input: object = {}): ChainParams {
  assertParamsObject(input);
  const params: ChainParams = { ...DEFAULT_CHAIN_PARAMS };
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (key === 'mode') {
      if (value !== 'game' && value !== 'playground') throw new Error('params.mode must be game or playground');
      params.mode = value;
      continue;
    }
    const target = ALIASES[key] ?? (key as NumericParam);
    const integral = INTEGRAL.includes(target);
    if (!integral) throw new Error(`params.${key} is not a map param`);
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || (integral && !Number.isInteger(n)))
      throw new Error(`params.${key} must be ${integral ? 'a whole number' : 'a number'} of at least 0`);
    params[target] = n;
  }
  return params;
}
