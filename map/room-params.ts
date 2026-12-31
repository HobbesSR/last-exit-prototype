/**
 * What a room asks the map chain for beyond the chain's own defaults (22.3, 53 "Live placement"). The chain
 * still leaves each of these off, so its sweep and saved recipes don't move. No imports, so a browser page
 * can read it without loading the generator.
 */

/** The library switches a room builds its regions with (42.100). */
export const ROOM_SWITCHES = Object.freeze({ regionYards: 'on', hazardSites: 'on', sceneLighting: 'on' } as const);
/** Those switches, the rounded edge (55) and the smooth tier field (14.1). */
export const ROOM_PARAMS = Object.freeze({ arenaEdge: 'enclosing', tierField: 'smooth', ...ROOM_SWITCHES } as const);
/** Each of those as the chain leaves it, for comparing a room's map with the chain's plain one. */
export const PLAIN_PARAMS = Object.freeze({ arenaEdge: 'stepped', tierField: 'zones', regionYards: 'off', hazardSites: 'off', sceneLighting: 'off' } as const);
