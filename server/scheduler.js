import { HZ } from '../shared/simulation/rules.ts';
import * as profiler from '../shared/profiler.ts';
export const TICK_MS = 1000 / HZ;
const WAKE_MS = Math.max(1, Math.round(TICK_MS / 8));
export const MAX_CATCHUP = 5;

// Time belongs to the application. A wake may advance several fixed simulation ticks.
/** @param {(elapsed: number, now: number) => void} advance */
export function startScheduler(advance) {
  let previous = performance.now();
  const timer = setInterval(() => {
    const now = performance.now(), elapsed = now - previous; previous = now;
    profiler.observe('loop.wake', elapsed); advance(elapsed, now);
  }, WAKE_MS);
  const stop = () => clearInterval(timer);
  /** Re-anchor the wake baseline after synchronous match startup so initialization is not billed as tick debt. */
  stop.reset = () => { previous = performance.now(); };
  return stop;
}
