/**
 * The shipped match-content sets (#1982), one JSON file each under `content/`, read at run time. A set is
 * frozen data: `content-6.json` is written out whole, and every other file names the set it `extends` and
 * carries only the top-level keys it replaces, with nested values written out in full. The build is plain
 * object spread: an override keeps an existing key's position, a new key appends in file order, so a
 * built set's key order is the order recordings and the frozen fixture keep (see `simulation/content.ts`).
 *
 * Browsers cannot list a folder, so every file is imported by name below; the content test checks that none
 * is missing. This folder imports only its own modules and JSON, so the map kernel may read it too (50).
 */
import set6 from './content/content-6.json' with { type: 'json' };
import set7 from './content/content-7.json' with { type: 'json' };
import set8 from './content/content-8.json' with { type: 'json' };
import set9 from './content/content-9.json' with { type: 'json' };
import set10 from './content/content-10.json' with { type: 'json' };
import set11 from './content/content-11.json' with { type: 'json' };
import set12 from './content/content-12.json' with { type: 'json' };
import set13 from './content/content-13.json' with { type: 'json' };
import set14 from './content/content-14.json' with { type: 'json' };
import setWeapons1 from './content/content-weapons-1.json' with { type: 'json' };
import set15 from './content/content-15.json' with { type: 'json' };
import set16 from './content/content-16.json' with { type: 'json' };
import setBleed1 from './content/content-bleed-1.json' with { type: 'json' };
import set17 from './content/content-17.json' with { type: 'json' };
import setTools1 from './content/content-tools-1.json' with { type: 'json' };
import setTools2 from './content/content-tools-2.json' with { type: 'json' };
import setTools3 from './content/content-tools-3.json' with { type: 'json' };
import setTools4 from './content/content-tools-4.json' with { type: 'json' };
import setTools5 from './content/content-tools-5.json' with { type: 'json' };
import set18 from './content/content-18.json' with { type: 'json' };
import setAutoReload1 from './content/content-auto-reload-1.json' with { type: 'json' };
import setManualWeaponPickup1 from './content/content-manual-weapon-pickup-1.json' with { type: 'json' };
import setBleed2 from './content/content-bleed-2.json' with { type: 'json' };
import setDeathBlood1 from './content/content-death-blood-1.json' with { type: 'json' };
import setBloodSearch1 from './content/content-blood-search-1.json' with { type: 'json' };
import setMatchTiming1 from './content/content-match-timing-1.json' with { type: 'json' };
import set19 from './content/content-19.json' with { type: 'json' };
import setManualToolPickup1 from './content/content-manual-tool-pickup-1.json' with { type: 'json' };
import setExplosiveBarrel1 from './content/content-explosive-barrel-1.json' with { type: 'json' };
import set20 from './content/content-20.json' with { type: 'json' };
import set21 from './content/content-21.json' with { type: 'json' };
import set22 from './content/content-22.json' with { type: 'json' };
import setBleed3 from './content/content-bleed-3.json' with { type: 'json' };
import set23 from './content/content-23.json' with { type: 'json' };
import setGladiators1 from './content/content-gladiators-1.json' with { type: 'json' };
import setMineFuse1 from './content/content-mine-fuse-1.json' with { type: 'json' };
import set24 from './content/content-24.json' with { type: 'json' };
import set25 from './content/content-25.json' with { type: 'json' };
import set26 from './content/content-26.json' with { type: 'json' };
import set27 from './content/content-27.json' with { type: 'json' };

/** The files, by id. A file's `id` must be the name it is listed under. */
/** Typed as imported, so `simulation/content.ts` can check every file's keys at compile time (review 1742). */
export const CONTENT_FILES = {
  'content-6': set6,
  'content-7': set7,
  'content-8': set8,
  'content-9': set9,
  'content-10': set10,
  'content-11': set11,
  'content-12': set12,
  'content-13': set13,
  'content-14': set14,
  'content-weapons-1': setWeapons1,
  'content-15': set15,
  'content-16': set16,
  'content-bleed-1': setBleed1,
  'content-17': set17,
  'content-tools-1': setTools1,
  'content-tools-2': setTools2,
  'content-tools-3': setTools3,
  'content-tools-4': setTools4,
  'content-tools-5': setTools5,
  'content-18': set18,
  'content-auto-reload-1': setAutoReload1,
  'content-manual-weapon-pickup-1': setManualWeaponPickup1,
  'content-bleed-2': setBleed2,
  'content-death-blood-1': setDeathBlood1,
  'content-blood-search-1': setBloodSearch1,
  'content-match-timing-1': setMatchTiming1,
  'content-19': set19,
  'content-manual-tool-pickup-1': setManualToolPickup1,
  'content-explosive-barrel-1': setExplosiveBarrel1,
  'content-20': set20,
  'content-21': set21,
  'content-22': set22,
  'content-bleed-3': setBleed3,
  'content-23': set23,
  'content-gladiators-1': setGladiators1,
  'content-mine-fuse-1': setMineFuse1,
  'content-24': set24,
  'content-25': set25,
  'content-26': set26,
  'content-27': set27,
};

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/**
 * Each set of `files` (keyed by id) with its `extends` chain resolved, as `{ ...parent, ...overrides }`.
 * Throws on an `id` that differs from its key, an unknown parent, or a cycle.
 */
export function buildContentSets(files: Readonly<Record<string, unknown>>): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  const built: Record<string, Record<string, unknown>> = {};
  const building = new Set<string>();
  const build = (id: string): Record<string, unknown> => {
    const done = built[id];
    if (done) return done;
    const raw = files[id];
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`content: ${id} is not an object`);
    const { extends: parentId, ...own } = raw as Record<string, unknown>;
    if (own.id !== id) throw new Error(`content: file ${id} names itself ${String(own.id)}`);
    if (building.has(id)) throw new Error(`content: ${id} extends itself through a cycle`);
    building.add(id);
    let set: Record<string, unknown>;
    if (parentId === undefined) set = { ...own };
    else {
      if (typeof parentId !== 'string' || !Object.hasOwn(files, parentId)) throw new Error(`content: ${id} extends unknown set ${String(parentId)}`);
      set = { ...build(parentId), ...own };
    }
    building.delete(id);
    return (built[id] = set);
  };
  for (const id of Object.keys(files)) build(id);
  return Object.fromEntries(Object.keys(files).map(id => [id, built[id]!]));
}

/** Every shipped set, built and deeply frozen. */
export const CONTENT_SETS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = deepFreeze(buildContentSets(CONTENT_FILES));
