import { initCore, type CoreExports } from './core.ts';
import { MOVEMENT_SPEED } from './movement.ts';
import { HZ } from './simulation/rules.ts';
import type { MotorSurface, Player, PlayerInput } from './types.ts';

export interface MotorTuningInput {
  readonly baseSpeed: readonly [number, number];
  readonly boost: readonly [number, number];
  readonly stun: number;
  readonly sneak: number;
  readonly acceleration: number;
  readonly braking: number;
}

/**
 * The motor's tuning, for the match and the client's prediction alike. It takes speed per second, while `MOVEMENT_SPEED` is
 * per tick.
 */
export const motorTuning = ({ acceleration, braking }: { acceleration: number; braking: number }): MotorTuningInput => ({
  baseSpeed: [MOVEMENT_SPEED.contestant * HZ, MOVEMENT_SPEED.gladiator * HZ],
  boost: [MOVEMENT_SPEED.contestantBoost, MOVEMENT_SPEED.gladiatorBoost],
  stun: MOVEMENT_SPEED.stun, sneak: MOVEMENT_SPEED.sneak, acceleration, braking,
});

export interface MotorActorInput {
  readonly role: Player['role'];
  readonly x: number;
  readonly y: number;
  readonly input: Pick<PlayerInput, 'x' | 'y' | 'sneak'>;
  readonly boost?: number | undefined;
  readonly stun?: number | undefined;
}

export interface MotorOutput {
  readonly x: number;
  readonly y: number;
  readonly accel: number;
}

export interface MotorQuery {
  eval(tuning: MotorTuningInput, actor: MotorActorInput, useSurfaces?: boolean): MotorOutput;
  evalBatch(tuning: MotorTuningInput, actors: readonly MotorActorInput[], useSurfaces?: boolean): MotorOutput[];
  dispose(): void;
}

const live = new FinalizationRegistry<{ core: CoreExports; pointer: number }>(({ core, pointer }) => core.motor_query_free(pointer));

const compareSurfaces = (a: MotorSurface, b: MotorSurface): number =>
  b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Create a batched core motor query (`tick::MotorQuery`) with pre-sorted map surfaces. */
export function createMotorQuerySync(core: CoreExports, surfaces: readonly MotorSurface[] = []): MotorQuery {
  const sorted = surfaces.length ? [...surfaces].sort(compareSurfaces) : [];
  const words = new Float64Array(sorted.length * 7);
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i]!, at = i * 7;
    words[at] = s.x; words[at + 1] = s.y; words[at + 2] = s.w; words[at + 3] = s.h;
    words[at + 4] = s.speed; words[at + 5] = s.traction; words[at + 6] = s.braking;
  }
  const buffer = words.byteLength ? core.core_alloc(words.byteLength) >>> 0 : 0;
  let pointer = 0;
  try {
    if (buffer) new Float64Array(core.memory.buffer, buffer, words.length).set(words);
    pointer = core.motor_query_new(buffer, sorted.length) >>> 0;
  } finally {
    if (buffer) core.core_free(buffer, words.byteLength);
  }
  const token = { core, pointer };
  let disposed = false;

  const evalBatch = (tuning: MotorTuningInput, actors: readonly MotorActorInput[], useSurfaces = true): MotorOutput[] => {
    if (disposed) throw new Error('motor-core: query is disposed');
    if (!actors.length) return [];
    const total = 8 + actors.length * 6;
    const inputPtr = core.motor_query_input(pointer, total) >>> 0;
    const buf = new Float64Array(core.memory.buffer, inputPtr, total);
    buf[0] = tuning.baseSpeed[0]; buf[1] = tuning.baseSpeed[1];
    buf[2] = tuning.boost[0]; buf[3] = tuning.boost[1];
    buf[4] = tuning.stun; buf[5] = tuning.sneak;
    buf[6] = tuning.acceleration; buf[7] = tuning.braking;
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i]!, at = 8 + i * 6;
      buf[at] = a.role === 'contestant' ? 0 : 1;
      buf[at + 1] = a.x; buf[at + 2] = a.y;
      buf[at + 3] = a.input.x ?? 0; buf[at + 4] = a.input.y ?? 0;
      buf[at + 5] = (a.boost ? 1 : 0) | (a.stun ? 2 : 0) | (a.input.sneak ? 4 : 0);
    }
    const outPtr = core.motor_query_run(pointer, useSurfaces ? 1 : 0, actors.length) >>> 0;
    const out = new Float64Array(core.memory.buffer, outPtr, actors.length * 3);
    const results: MotorOutput[] = new Array(actors.length);
    for (let i = 0; i < actors.length; i++) {
      const at = i * 3;
      results[i] = { x: out[at]!, y: out[at + 1]!, accel: out[at + 2]! };
    }
    return results;
  };

  const query: MotorQuery = {
    eval: (tuning, actor, useSurfaces = true) => evalBatch(tuning, [actor], useSurfaces)[0]!,
    evalBatch,
    dispose() {
      if (disposed) return;
      disposed = true;
      live.unregister(query);
      core.motor_query_free(pointer);
    },
  };
  live.register(query, token, query);
  return query;
}

export async function createMotorQuery(surfaces: readonly MotorSurface[] = []): Promise<MotorQuery> {
  return createMotorQuerySync(await initCore(), surfaces);
}
