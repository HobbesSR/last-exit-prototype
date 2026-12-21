import type { Player } from '../types.ts';

// Mixed temperaments create occasional betrayal, rather than every converging bot starting
// a deathmatch simultaneously. All bots can retaliate; roughly one third initiate disputes,
// and under `hearingResponse` follow gunfire (#685).
export const isOpportunistic = (p: Pick<Player, 'id'>): boolean => p.id.charCodeAt(p.id.length - 1) % 3 === 0;
