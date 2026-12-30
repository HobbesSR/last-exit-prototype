/** Caller overrides for macro's default game parameters (51.3). */
import { DEFAULT_CHAIN_PARAMS } from './placement.ts';
import type { ArenaEdgeName, ChainParams, TierFieldName } from './types.ts';

function assertParamsObject(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('params must be an object');
}

type NumericParam = Exclude<keyof ChainParams, 'mode' | 'arenaEdge' | 'tierField'>;
const INTEGRAL: readonly NumericParam[] = ['zoneWidth', 'zoneHeight', 'exitCount', 'contestantCount', 'hunterCount', 'starterToolCount'];
/** Body radii in world units (#1982): positive, and not necessarily whole. */
const RADII: readonly NumericParam[] = ['contestantBody', 'hunterBody'];
/** The map edges a recipe can ask for (55); the first is the default. */
export const ARENA_EDGES: readonly ArenaEdgeName[] = ['stepped', 'inscribed', 'enclosing'];
export const TIER_FIELDS: readonly TierFieldName[] = ['zones', 'smooth'];
/** Shorter names the CLI has always taken. */
const ALIASES: Record<string, NumericParam> = { exits: 'exitCount', contestants: 'contestantCount', hunters: 'hunterCount', starterTools: 'starterToolCount' };

/**
 * The value each optional param means when absent: its off value. An opt-in param is absent from
 * every recipe made before it, so a reader that compares recipes compares {@link paramValue}s,
 * and absent and off are the same recipe (#1678).
 */
const OFF: Partial<Record<keyof ChainParams, ChainParams[keyof ChainParams]>> = { starterToolCount: 0, arenaEdge: 'stepped', tierField: 'zones' };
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
    if (key === 'arenaEdge') {
      if (!ARENA_EDGES.includes(value as ArenaEdgeName)) throw new Error(`params.arenaEdge must be one of ${ARENA_EDGES.join(', ')}`);
      params.arenaEdge = value as ArenaEdgeName;
      continue;
    }
    if (key === 'tierField') {
      if (!TIER_FIELDS.includes(value as TierFieldName)) throw new Error(`params.tierField must be one of ${TIER_FIELDS.join(', ')}`);
      params.tierField = value as TierFieldName;
      continue;
    }
    const target = ALIASES[key] ?? (key as NumericParam);
    const integral = INTEGRAL.includes(target);
    if (!integral && !RADII.includes(target)) throw new Error(`params.${key} is not a map param`);
    const n = Number(value);
    if (!integral) {
      if (!Number.isFinite(n) || n <= 0) throw new Error(`params.${key} must be a positive radius`);
    } else if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n))
      throw new Error(`params.${key} must be a whole number of at least 0`);
    params[target] = n;
  }
  const bodiesError = bodyParamsProblem(params);
  if (bodiesError) throw new Error(`params.${bodiesError}`);
  return params;
}

/** Why the body params can't be used: they are positive radii, stated together or not at all. */
export function bodyParamsProblem(params: Partial<ChainParams>): string | undefined {
  const { contestantBody, hunterBody } = params;
  if (contestantBody === undefined && hunterBody === undefined) return undefined;
  for (const [key, value] of [['contestantBody', contestantBody], ['hunterBody', hunterBody]] as const)
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
      return `${key} must be a positive radius stated with the other body, not ${String(value)}`;
  return undefined;
}
