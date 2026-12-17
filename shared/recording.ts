/**
 * What a recording says about itself, and whether this build can play it. One owner, because a
 * reader and a writer that each decide compatibility separately drift the way the sight rule did.
 *
 * Two numbers, not one, and the pair is the point. `schema` says what a recording *is*; `minSchema`
 * says the oldest reader that can still make sense of it. Additive format changes — a new optional
 * field — bump `schema` and leave `minSchema` alone, so clients written before the change
 * keep playing recordings written after it. Only a change that genuinely breaks older readers bumps
 * `minSchema`. With a single number every bump would lock out every older client whether it needed
 * to or not, and widening compatibility again would mean a second format migration.
 *
 * The reader's policy stays deliberately simple: a floor, `MIN_SCHEMA`. That is not a constraint of
 * the format. Because compatibility is expressed over integers that both sides record, a reader can
 * later apply any policy it likes — a range, a set of supported versions, a per-feature table —
 * without the recordings changing shape again. Policy lives in the reader; the recording only
 * states facts about itself.
 *
 * `version` in the same header is a different axis and keeps its meaning: which simulation rules
 * produced the recording. A reader needs the schema pair to decide whether it can *read* a file;
 * `version` tells it what the contents *mean*. See [26](../docs/26-recording-contract.md).
 */

export const AMMO_NAMES_SCHEMA = 28;
/**
 * The first schema whose stored frames carry each exit's `exitSlots` and a player's `channel`, and no `cellChargeTicks`
 * or `charging` (#1538's client step, 26). A schema 30 opening frame is translated before it is compared.
 */
export const EXIT_SLOTS_SCHEMA = 31;

/**
 * The recording schema the default tick writes. Schema 33 (#1558) adds a player's pending `bleed` and the kit channel to
 * stored frames; schema 34 (#1558 step 4) adds blood to the core's state and stored frames; schema 35 (#1558 step 5) adds
 * burnt maximum health to the core's state and a player's stored `burnt`; schema 36 (#1570) adds each blood drop's decal
 * `radius` to the core's state and stored frames, and the bleed drain's share and floor to the setup; schema 37 (#1572)
 * adds cumulative `bleedDrained` and `hitDamaged` to the core's state and a player's stored record. Schema 38 (#1582)
 * adds contestant tool identity to item records and anchored grapple endpoints to stored frames. Schema 39 (#1585)
 * adds projector state and battery capacities. Schema 40 (#1586) adds the stun pulse tool, ring and charge-spend event.
 * Schema 41 (#1587) adds the contestant dash tool, dash state in actor rows and dash effect. Schema 42 (#1588) adds
 * stackable throwable tools, throwable projectile tags, detonation facts and explosion/flash/concussion effects.
 * Schema 43 (#1602) removes the ordinary shield consumable from the item/utility tables.
 * Schema 44 (#1614) adds cumulative `reloadsCompleted` to inventory state and player records.
 * Schema 45 (#1566) adds the match's effective content to the replay setup (`setup.content`).
 * Schema 46 (#1798) adds an optional quarter `turn` to the map's loot containers, the angle their bodies start at.
 * Schema 47 (#1739) adds explosive barrel state (`barrels`), `BarrelExploded` facts, and optional `profile`/`fuse` on prop owners.
 * Schema 48 (#1982) changes the shape of `setup.content`'s actor geometry to one size per role: a stated head and body, and a
 * `legacy` block of the sizes that predate it (see `ROLE_GEOMETRY_SCHEMA`).
 * Schema 49 (#1978) adds fixed trunk targets to map containers and openedTrunks to stored frames.
 * Schema 50 (#1982) adds `reaches` (with their centre or edge `basis`) and `respawn` to `setup.content` (see `REACHES_SCHEMA`).
 */
export const SCHEMA = 50;
/** The first schema whose replay setup carries the match's effective content values (26, #1566). */
export const CONTENT_SETUP_SCHEMA = 45;
/**
 * The first schema whose recorded content states each role's geometry as `{ headRadius, bodyRadius, legacy? }` (26, #1982).
 * Schemas 45 to 47 stored `{ headRadius, bodyRadius, hurtRadius }`; replay translates them, naming the hit radius and
 * navigation clearance those matches ran with in `legacy`.
 */
export const ROLE_GEOMETRY_SCHEMA = 48;
/**
 * The first schema whose recorded content states its interaction `reaches` and `respawn` rules (26, #1982). Replay gives an
 * older archive the centre-measured values every match ran under before.
 */
export const REACHES_SCHEMA = 50;
/** The opt-in tick's spent-queue archive format (26). */
export const TICK_RECORDING_SCHEMA = SCHEMA;
/**
 * The first schema whose frames the core's output builds (26, #1344). Replay reconstruction compares the opening frame
 * after translating the pre-28 ammo and weapon names. Schema 30 (#1538) moves the rules (channels, an exit list), so an
 * older archive's opening still rebuilds but its later ticks no longer replay to its frames. Schema 32 (#1558) adds
 * bleed, the bandage and the channelled kit to the core's state and setup; default content decodes as before.
 */
export const CORE_FRAMES_SCHEMA = 26;
/**
 * The oldest schema this build can read: the first with both cell-masked chain maps and the
 * engine-free physics presentation every match now records.
 */
export const MIN_SCHEMA = 10;
/**
 * The first schema stored as lines with delta frames (#901, `shared/recording-format.ts`). A reader older
 * than this cannot read one at all, so every recording written since declares it as its `minSchema`.
 */
export const LINES_SCHEMA = 17;

/** The first reader of relational bodies, dynamic gates and structured events. */
export const RELATIONAL_SCHEMA = 20;

/** The `minSchema` a match recording declares. */
export function minimumReaderForMatch(): number {
  return SCHEMA;
}

/**
 * Why a recording cannot be played, or `ok`. The wording belongs to whatever is showing it, so this
 * returns the reason rather than a sentence.
 *
 * - `too-new` — written by a later build that declared older readers cannot cope.
 * - `too-old` — below this build's supported floor, `MIN_SCHEMA`.
 */
export type RecordingFit = 'ok' | 'too-new' | 'too-old';

const count = (value: unknown): number => Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0;

export function recordingFit(header: unknown): RecordingFit {
  const record = (header ?? {}) as { schema?: unknown; minSchema?: unknown };
  if (count(record.minSchema) > SCHEMA) return 'too-new';
  if (count(record.schema) < MIN_SCHEMA) return 'too-old';
  return 'ok';
}
