import { contentById, contentSizes, matchDuration, type MapSizeInput } from './simulation/content.ts';
import { assertEnumKeys, KITS, WEAPONS } from './enum-tables.ts';
import type { ContentPresentation, MatchContent, RecordingPresentation, Role } from './types.ts';

/**
 * The display side of a match's content (22.7): a plain, frozen descriptor a browser can label a
 * match with, and the rules for finding one for a recording. Display data only. It holds no actor,
 * secret or command, cannot instantiate a simulation, and grants nothing; the server still decides
 * which kit, pickup or input is allowed.
 */

const freeze = (p: ContentPresentation): ContentPresentation => {
  for (const entry of [...p.weapons, ...p.kits]) Object.freeze(entry);
  Object.freeze(p.weapons); Object.freeze(p.kits); Object.freeze(p.capacity);
  if (p.actorGeometry) {
    Object.freeze(p.actorGeometry.contestant);
    Object.freeze(p.actorGeometry.gladiator);
    Object.freeze(p.actorGeometry);
  }
  return Object.freeze(p);
};

const copyGeometry = (geometry: NonNullable<ContentPresentation['actorGeometry']>) => ({
  contestant: { headRadius: geometry.contestant.headRadius, bodyRadius: geometry.contestant.bodyRadius, hurtRadius: geometry.contestant.hurtRadius },
  gladiator: { headRadius: geometry.gladiator.headRadius, bodyRadius: geometry.gladiator.bodyRadius, hurtRadius: geometry.gladiator.hurtRadius },
});

/** The descriptor's geometry for content: the head, the body and the hurt radius combat uses (#1982). */
function describeGeometry(content: MatchContent): NonNullable<ContentPresentation['actorGeometry']> {
  const sizes = contentSizes(content), role = (r: Role) => ({ headRadius: sizes[r].head, bodyRadius: sizes[r].body, hurtRadius: sizes[r].hurt });
  return copyGeometry({ contestant: role('contestant'), gladiator: role('gladiator') });
}

/** Describe content for display in the declared vocabulary order. */
export function describeContent(content: MatchContent, size?: MapSizeInput): ContentPresentation {
  assertEnumKeys(content.weapons, WEAPONS, 'weapon');
  assertEnumKeys(content.kits, KITS, 'kit');
  return freeze({
    contentId: content.id,
    weapons: WEAPONS.flatMap(id => {
      const weapon = content.weapons[id];
      return weapon ? [{ id, name: weapon.name, ammo: weapon.ammo }] : [];
    }),
    // The kits on offer, not only those the roster starts with, which may seat fewer kits than it offers.
    kits: KITS.filter(id => Object.hasOwn(content.kits, id)).map(id => {
      const { name, skill, color, profile } = content.kits[id];
      // The legacy and pursuit Hook share an id, but wear different costumes.
      return { id, name, skill, color, ...(profile ? { pursuit: true } : {}) };
    }),
    capacity: { contestant: content.roster.contestants.length, gladiator: content.roster.gladiators.length },
    durationTicks: matchDuration(content, size),
    actorGeometry: describeGeometry(content),
  });
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const radius = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
function readGeometry(value: unknown): ContentPresentation['actorGeometry'] | null {
  if (!record(value)) return null;
  const contestant = value.contestant, gladiator = value.gladiator;
  if (!record(contestant) || !record(gladiator)) return null;
  for (const role of [contestant, gladiator]) {
    if (!radius(role.headRadius) || !radius(role.bodyRadius) || !radius(role.hurtRadius)) return null;
  }
  return copyGeometry({
    contestant: { headRadius: contestant.headRadius as number, bodyRadius: contestant.bodyRadius as number, hurtRadius: contestant.hurtRadius as number },
    gladiator: { headRadius: gladiator.headRadius as number, bodyRadius: gladiator.bodyRadius as number, hurtRadius: gladiator.hurtRadius as number },
  });
}

function entries<T>(value: unknown, read: (entry: Record<string, unknown>) => T | null): (T & { id: string })[] | null {
  if (!Array.isArray(value)) return null;
  const out: (T & { id: string })[] = [], seen = new Set<string>();
  for (const entry of value) {
    if (!record(entry) || !id(entry.id) || seen.has(entry.id)) return null;
    const fields = read(entry);
    if (!fields) return null;
    seen.add(entry.id); out.push({ id: entry.id, ...fields });
  }
  return out;
}

/**
 * A validated, detached copy of a descriptor, or null. The whole shape must hold: nothing is merged
 * piecemeal with this build's content. Extra fields are dropped. With `expectedContentId`, the
 * descriptor must name exactly that content.
 */
export function readPresentation(value: unknown, expectedContentId?: string): ContentPresentation | null {
  if (!record(value) || !id(value.contentId)) return null;
  if (expectedContentId !== undefined && value.contentId !== expectedContentId) return null;
  const weapons = entries(value.weapons, e => typeof e.name === 'string' && count(e.ammo) ? { name: e.name, ammo: e.ammo } : null);
  const kits = entries(value.kits, e => typeof e.name === 'string' && typeof e.skill === 'string'
    ? { name: e.name, skill: e.skill, ...(count(e.color) ? { color: e.color as number } : {}), ...(e.pursuit === true ? { pursuit: true } : {}) }
    : null);
  const capacity = value.capacity;
  if (!weapons || !kits || !record(capacity) || !count(capacity.contestant) || !count(capacity.gladiator)) return null;
  if (!positive(value.durationTicks)) return null;
  const actorGeometry = Object.hasOwn(value, 'actorGeometry') ? readGeometry(value.actorGeometry) : undefined;
  if (actorGeometry === null) return null;
  return freeze({
    contentId: value.contentId, weapons, kits,
    capacity: { contestant: capacity.contestant, gladiator: capacity.gladiator },
    durationTicks: value.durationTicks,
    ...(actorGeometry ? { actorGeometry } : {}),
  });
}

/**
 * Labels for retired physics-era content sets (`content-loot-1`, `content-ammo-1`, #1427):
 * both descended from `content-7` and shared its display metadata.
 */
const RETIRED: ReadonlyMap<string, ContentPresentation> = new Map(
  ['content-loot-1', 'content-ammo-1'].map(contentId => [contentId, freeze({ ...describeContent(contentById('content-7')), contentId })]),
);

function retained(contentId: string): ContentPresentation | null {
  const retired = RETIRED.get(contentId);
  if (retired) return retired;
  try { return describeContent(contentById(contentId)); } catch { return null; }
}

/**
 * Display metadata for a recording header, in order: a valid embedded descriptor matching its content
 * id (even one this build does not know), the retained descriptor of a known id, and otherwise none.
 * Never a format error, and never a resimulation; `recordingFit` alone decides whether the archive plays.
 */
export function resolveRecordingPresentation(header: unknown): RecordingPresentation {
  const h = record(header) ? header : {};
  const contentId = h.contentId;
  if (!id(contentId)) return { source: 'unknown', presentation: null };
  const embedded = readPresentation(h.presentation, contentId);
  if (embedded) return { source: 'embedded', presentation: embedded };
  const known = retained(contentId);
  return known ? { source: 'retained', presentation: known } : { source: 'unknown', presentation: null };
}
