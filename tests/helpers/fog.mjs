import { FOG_CONCEALED, FOG_LIT, initCoreSight } from '../../shared/sight-core.ts';
import { inSightViewport } from '../../shared/view.ts';

const core = await initCoreSight();
export const roofAtPoint = (map, eye) => core.fogPoints(map, eye, []).roof;
export const roofConcealsPoint = (map, eye, target) =>
  !!(core.fogPoints(map, eye, [target]).flags[0] & FOG_CONCEALED);

export function pointVisibility(sight, map) {
  return (x, y) => !!sight && inSightViewport(sight, x, y)
    && core.fogPoints(map, sight.eye, [{ x, y }], sight.points).flags[0] === FOG_LIT;
}
