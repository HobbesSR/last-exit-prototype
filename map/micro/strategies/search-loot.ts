import { draw, type LootCandidate, type LootPlacementRequest, type PatchOffer, type RegionBrief } from '../sdk.ts';

/** Builder-owned placement experiment (#2211, 17.8). */
export function searchLoot(brief: RegionBrief): boolean {
  const profile = brief.parameters?.lootProfile;
  if (profile === undefined || profile === 'standard') return false;
  if (profile !== 'search') throw new Error('lootProfile must be standard or search');
  return true;
}

export function irregularDistrict(brief: RegionBrief): boolean {
  const layout = brief.parameters?.districtLayout;
  if (layout === undefined || layout === 'regular') return false;
  if (layout !== 'irregular') throw new Error('districtLayout must be regular or irregular');
  return true;
}

/** Child briefs inherit only what the offer names. Carry the approach check
 * through a second yard handoff even when using the standard loot budget. */
export function delegatedSearch(brief: RegionBrief): Pick<PatchOffer, 'parameters'> {
  const parameters: Record<string, string> = {};
  if (searchLoot(brief)) parameters.lootProfile = 'search';
  if (irregularDistrict(brief)) parameters.districtLayout = 'irregular';
  return Object.keys(parameters).length ? { parameters } : {};
}

const ammo: LootPlacementRequest = { id: 'loose-ammo', table: 'starter', labels: ['ammo'] };
const common: LootPlacementRequest = { id: 'common', table: 'common', labels: ['common'] };
const medical: LootPlacementRequest = { id: 'supply', table: 'starter', labels: ['consumable'] };
export const toolCase: LootPlacementRequest = { id: 'tool', table: 'general', labels: ['tool'], container: 'starred-case' };

/** A label list is a union within a tier. A spare cell gets its own site:
 * in a mixed supply roll it can be the only match for several tiers. */
export function stockroomSearch(brief: RegionBrief, floor: number): LootPlacementRequest[] {
  const size = brief.cellSize;
  const gun: LootPlacementRequest = { id: 'case', table: 'general', labels: ['weapon'], container: 'gun-case', minSeparation: 8 * size };
  const spare: LootPlacementRequest = { id: 'battery', table: 'general', labels: ['battery'], minSeparation: 4 * size };
  const requests: LootPlacementRequest[] = [
    { id: 'weapon', table: 'general', labels: ['weapon'], minSeparation: 4 * size },
    spare,
  ];
  // Only the rooms or warehouses that stood count. Spread repeat prizes out
  // before placing ordinary supplies, which can fit in smaller pockets.
  for (let n = 1; n <= 5 && floor >= n * 230; n++) requests.push(gun);
  for (let n = 1; n <= 3 && floor >= n * 300; n++) requests.push({ ...toolCase, minSeparation: 7 * size });
  for (let n = 1; n <= 2 && floor >= n * 320; n++) requests.push(spare);
  requests.push(medical, ammo);
  for (let n = 1; n <= 6 && floor >= n * 150; n++) requests.push(n % 3 ? common : medical);
  return requests;
}

/** Search the retained warehouses first. A loading crew keeps a basic spare
 * at the dock, outside the warehouse, within the compound's perimeter. */
export function depotSearch(brief: RegionBrief, floor: number, compound?: {
  inHall: (p: LootCandidate) => boolean;
  inYard: (p: LootCandidate) => boolean;
}): LootPlacementRequest[] {
  const requests: LootPlacementRequest[] = [];
  if (floor) {
    const indoor = (p: LootCandidate) => p.underRoof;
    requests.push({ ...toolCase, accepts: compound?.inHall ?? indoor });
    for (const request of stockroomSearch(brief, floor)) requests.push({ ...request, accepts: indoor });
  }
  if (compound) requests.push({ id: 'dock-battery', table: 'starter', labels: ['battery'],
    accepts: compound.inYard, minSeparation: 5 * brief.cellSize });
  requests.push({ id: 'ammo-canister', table: 'starter', labels: ['ammo'], container: 'ammo-canister',
    spots: ['hallway-end', 'alcove', 'cover'], accepts: compound?.inYard ?? (p => !p.underRoof) });
  return requests;
}

/** A salvaged sidearm, a few loose supplies and an occasional intact case.
 * Use only the surviving rooms, however large the surrounding debris field. */
export function ruinSearch(brief: RegionBrief, floor: number): LootPlacementRequest[] {
  const finds: LootPlacementRequest[] = [{ id: 'weapon', table: 'starter', labels: ['weapon'] }];
  if (draw(brief.seed, 0, 0, 721) < 0.4) finds.push(toolCase);
  if (floor >= 200) finds.push({ id: 'case', table: 'starter', labels: ['weapon'], container: 'gun-case', minSeparation: 8 * brief.cellSize });
  if (draw(brief.seed, 0, 0, 722) < 0.35) finds.push({ id: 'battery', table: 'starter', labels: ['battery'] });
  finds.push(common, ammo, medical);
  for (let n = 1; n <= 5 && floor >= n * 80; n++) finds.push(common);
  return finds;
}

/** Give every room a turn before returning to one. A case that fits nowhere
 * leaves the next, possibly smaller, find free to try the whole building. */
export function searchRooms<Room>(rooms: readonly Room[], requests: readonly LootPlacementRequest[],
  put: (room: Room, request: LootPlacementRequest) => boolean): void {
  const cases = new Set<Room>();
  const queue = [...rooms];
  for (const request of requests) {
    const index = queue.findIndex(room => (!request.container || !cases.has(room)) && put(room, request));
    if (index < 0) continue;
    const room = queue[index]!;
    if (request.container) cases.add(room);
    queue.splice(index, 1);
    queue.push(room);
  }
}
