import type { Vec2, World } from '../types.ts';

export const WORLD_WIDTH: World = 24000, WORLD_HEIGHT: World = 12000;

/** Every exit a map has: its `exits` list, or `exit` alone on a map that states none (#1538). */
export const mapExits = (map: { exit?: Vec2 | undefined; exits?: readonly Vec2[] | undefined }): readonly Vec2[] =>
  map.exits ?? (map.exit ? [map.exit] : []);
