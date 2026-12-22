import type { CoreExports } from '../core.ts';
import { putBodySpec } from '../simulation/tick-layout.generated.ts';
import { WordWriter } from '../simulation/words.ts';
import { setupBody } from './body-spec.ts';
import type { BodySpec, MotorIntent, PhysicsContact, Transform } from './types.ts';

const live = new FinalizationRegistry<{ core: CoreExports; pointer: number }>(({ core, pointer }) => core.prediction_free(pointer));

/** A correction-local solve. Callers supply only the ordered footprints visible to the client. */
export function createPredictionIsland(core: CoreExports, bodies: readonly BodySpec[], observe: boolean) {
  const w = new WordWriter();
  w.u32(bodies.length);
  for (const body of bodies) putBodySpec(w, setupBody(body));
  const words = w.done();
  const buffer = core.core_alloc(words.byteLength) >>> 0;
  let pointer: number;
  try {
    new Float64Array(core.memory.buffer, buffer, words.length).set(words);
    pointer = core.prediction_new(buffer, words.length) >>> 0;
  } finally {
    core.core_free(buffer, words.byteLength);
  }
  if (!pointer) throw new Error('core rejected prediction bodies');
  const names = observe ? bodies.map(body => body.id) : [];
  const island = {
    step(motor: MotorIntent): { pose: Transform; contacts: PhysicsContact[] } {
      if (!pointer) throw new Error('prediction island is disposed');
      const out = core.prediction_step(pointer, motor.x, motor.y, motor.accel, observe ? 1 : 0) >>> 0;
      const [x, y, angle, vx, vy, omega, sleeping, count] = new Float64Array(core.memory.buffer, out, 8);
      const pose = { x: x!, y: y!, angle: angle!, vx: vx!, vy: vy!, omega: omega!, sleeping: sleeping !== 0 };
      const contacts: PhysicsContact[] = [];
      if (count) {
        const rows = new Float64Array(core.memory.buffer, out + 8 * 8, count * 4);
        for (let i = 0; i < rows.length; i += 4) {
          contacts.push({ substep: rows[i]!, a: names[rows[i + 1]!]!, b: names[rows[i + 2]!]!,
            type: rows[i + 3] ? 'start' : 'stop' });
        }
      }
      return { pose, contacts };
    },
    dispose() {
      if (!pointer) return;
      live.unregister(island);
      core.prediction_free(pointer);
      pointer = 0;
    },
  };
  live.register(island, { core, pointer }, island);
  return island;
}
