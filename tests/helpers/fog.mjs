import { FOG_CONCEALED, initCoreSight } from '../../shared/sight-core.ts';
import { pointIsLit } from '../../shared/view.ts';

const core = await initCoreSight();
export const roofAtPoint = (map, eye) => core.fogPoints(map, eye, []).roof;
export const roofConcealsPoint = (map, eye, target) =>
  !!(core.fogPoints(map, eye, [target]).flags[0] & FOG_CONCEALED);

export function pointVisibility(sight, map) {
  const flagAt = (x, y) => core.fogPoints(map, sight.eye, [{ x, y }], sight.points).flags[0];
  return (x, y) => pointIsLit(sight, flagAt, x, y);
}
