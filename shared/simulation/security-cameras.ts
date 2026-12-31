import { cos, sin } from '../math.ts';
import { lineClear } from '../sight.ts';
import type { CollisionMap, Sensor } from '../types.ts';

// Cameras are mounted beside building corners. Face down the clearest lane, using
// static walls only so opening a door, fog and replay seeks never turn the housing.
// The same map and rule choose the headings at match setup and on the client.
const bearings = Array.from({ length: 16 }, (_, i) => {
  const angle = i * Math.PI / 8;
  return { angle, x: cos(angle), y: sin(angle) };
});

export function cameraHeadings(map: CollisionMap & { sensors: Sensor[] }, range: number): number[] {
  const fixed = { ...map, gates: [] };
  return map.sensors.map(sensor => {
    const scores = bearings.map(({ x, y }) => {
      for (const fraction of [1, 0.6, 0.3]) {
        const end = { x: sensor.x + x * range * fraction, y: sensor.y + y * range * fraction };
        if (lineClear(fixed, sensor, end)) return fraction;
      }
      return 0;
    });
    let best = -1, heading = 0;
    for (const [index, score] of scores.entries()) {
      // Prefer a clear centre, then enough open ground for both sides of the cone.
      const total = 3 * score + scores.at(index - 1)! + scores[(index + 1) % scores.length]!;
      if (total > best) {
        best = total;
        heading = bearings[index]!.angle;
      }
    }
    return heading;
  });
}
