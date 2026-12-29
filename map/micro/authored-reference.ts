import { briefErrors } from './region-types.ts';
import { PLACEABLES, buildPlaceable } from './placeables/index.ts';
import { placeableErrors, placedElements } from './placeables/placeable.ts';
import { builtRegion } from './result.ts';
import { appearanceChoice, authoredRunErrors, compileRun, obstacleAppearance, type AuthoredAppearanceChoice, type AuthoredRun } from './authored-run.ts';
import { authoredLightErrors, compileLights, liftLights, type AuthoredLight } from './authored-light.ts';
import { appearanceNameIssues } from '../../shared/appearance-names.ts';
import { elementShapes, validShape } from './geometry.ts';
import { cellComponents } from './components.ts';
import { patchFootprintKey, prepareDelegation, type BriefCrossing } from './delegation.ts';
import { perimeterHints } from './hints.ts';
import { validatePortalReach } from './portals.ts';
import { bounds } from '../../shared/shape.ts';
import { convexPieces } from '../../shared/shape-construction.ts';
import { CONTAINER_FOOTPRINTS, SITE_KINDS, containerFootprint, type SiteKind } from '../kernel/contract.ts';
import type { Placeable } from './placeables/placeable.ts';
import type { BuildingAllocation, BuildingDesign } from './building/design.ts';
import type { BuildingRealization } from './building/realize.ts';
import type { BuildingTrace } from './building/trace.ts';
import type { BuiltRegion, Cell, CoreElementSite, LootSite, RegionBrief, RegionElement } from './types.ts';
import type { ObstacleKind, Vec2 } from '../../shared/types.ts';
import type { Shape } from '../../shared/shape.ts';

export type { AuthoredAppearanceChoice, AuthoredRun, AuthoredRunGap } from './authored-run.ts';

export const AUTHORED_REFERENCE_VERSION = 'authored-region-2' as const;

export const AUTHORED_SITE_KINDS: readonly SiteKind[] = SITE_KINDS;

export const AUTHORED_OBSTACLE_KINDS: readonly ObstacleKind[] = Object.freeze([
  'ruin-wall',
  'building',
  'window',
  'container',
  'crate',
  'pipe',
  'low-rubble',
  'tree',
  'hedge',
  'chain-link',
  'concrete-barrier',
  'bed',
  'desk',
  'table',
]);

/** One placed placeable instance inside an authored region reference. */
export interface AuthoredPlaceable {
  id: string;
  placeableId: string;
  params: Record<string, unknown>;
  cell: Cell;
  note?: string;
}

/** One raw freeform polygon obstacle inside an authored region reference. */
export interface AuthoredPolygon {
  id: string;
  points: Vec2[];
  kind: ObstacleKind;
  appearance?: AuthoredAppearanceChoice;
  note?: string;
}

/** An imported element retains its complete template and independent editor identity. */
export interface AuthoredElement {
  id: string;
  element: RegionElement;
  note?: string;
}

/**
 * One example of what a builder might place inside the reference's brief (#1733). Item ids and
 * groups are scoped to their fill, so two fills may reuse an id.
 */
export interface AuthoredFill {
  /** Unique within the reference; the editor's fill picker shows it. */
  name: string;
  note: string;
  placeables: AuthoredPlaceable[];
  polygons: AuthoredPolygon[];
  /** Wall and fence runs on the grid (`authored-run.ts`). Optional: older documents have none. */
  runs?: AuthoredRun[];
  /** Light drawn over the fill, in paint order (`authored-light.ts`). It stands on nothing. */
  lights?: AuthoredLight[];
  elements?: AuthoredElement[];
  loot?: LootSite[];
  coreElements?: CoreElementSite[];
  groups?: (string | number)[][];
  /**
   * Cells of the brief this fill gives up to other builders (#1733, 20.7). A fill may give up
   * different cells from another fill of the same brief. Stored here; the placement rule that
   * reads them is #1734's.
   */
  relinquished?: Cell[];
  /**
   * Written by the Region Editor when the document was saved while this fill broke the portal
   * promise: the reach check's messages at save. A record, not an input; absent when it held.
   */
  portalPromiseBroken?: string[];
}

/**
 * Editable region reference document (`authored-region-2`, #1733): one brief, which is what a
 * builder receives, and one or more named fills, each an example of what it places inside.
 * Each fill compiles to `region-2` without discarding authoring structure.
 */
export interface AuthoredRegionReference {
  version: typeof AUTHORED_REFERENCE_VERSION;
  brief: RegionBrief;
  bodyProfile?: 'live' | 'cell';
  /** Notes on the region as a whole; each fill carries its own note. */
  notes: string;
  fills: AuthoredFill[];
}

/**
 * What a fill's relinquished cells became when prepared as a runtime handoff (#1733, 20.10.1): the
 * patches given up, each with the brief a receiving builder would get, and the crossings that pair
 * the retained brief with them. A patch the preparation refused stays with the fill, with its reason.
 */
export interface AuthoredHandoff {
  children: { key: string; cells: Cell[] }[];
  crossings: BriefCrossing[];
  rejected: { cells: Cell[]; reason: string }[];
}

/** Compiled output of an authored region reference. */
export interface CompiledAuthoredReference {
  /** Its `brief` is the brief the fill retains: the reference's brief less any cells handed off. */
  result: BuiltRegion & Pick<AuthoredRegionReference, 'bodyProfile'>;
  warnings: string[];
  traces: BuildingTrace[];
  /** Present when the fill relinquishes cells. */
  handoff?: AuthoredHandoff;
}

/** The region type a relinquished patch is offered to. No builder runs on it in the editor. */
export const RELINQUISHED_TYPE = 'relinquished';

/** A fill's placed content, as its handoff preparation reads it. */
export interface FillContent {
  /** Every obstacle and gate shape: nothing placed may sit in a handed-off patch or its crossing. */
  blockers: Shape[];
  /** The shapes a hunter cannot pass, for the retained routes: gates follow the portal check's door policy. */
  walls: Shape[];
  /** Loot and core sites, which stay with the retained owner. */
  sites: (LootSite | CoreElementSite)[];
}

/**
 * Prepare a fill's relinquished cells as the runtime prepares a builder's handoff
 * (`prepareDelegation`, 20.10.1), with the fill's placed geometry as the parent's declared
 * blockers. Each connected group of cells is one offer, tried in turn on top of the ones
 * already accepted. The retained brief comes back with the smaller owned area, a crossing
 * portal to each accepted patch, the hints along the seam and the crossing's clear margin.
 * An offer is refused, and its cells stay with the fill, when geometry blocks every crossing
 * or sits in the patch, when a loot or core site sits on its cells, or when the retained
 * brief's portals would no longer reach each other through the fill's walls (20.10.1,
 * transaction invariants). A portal that already failed before the handoff doesn't refuse it.
 */
export function prepareFillHandoff(brief: RegionBrief, relinquished: readonly Cell[], content: FillContent): { retained: RegionBrief; handoff: AuthoredHandoff } {
  // In the preparation's own key order, so each offer is tried after every one already accepted.
  const offers = cellComponents(relinquished.map(c => ({ x: c.x, y: c.y })))
    .map(cells => ({ key: patchFootprintKey(cells), type: RELINQUISHED_TYPE, cells }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const size = brief.cellSize, rejected: AuthoredHandoff['rejected'] = [];
  const delegate = (key: string) => `${brief.id}/delegate/${encodeURIComponent(key)}`;
  const named = (text: string, key: string) => text.split(delegate(key)).join('the relinquished cells');
  const portalName = (id: string) => id.startsWith(`${brief.id}/interface/`) ? 'the new crossing' : `portal ${id}`;
  const reach = (candidate: RegionBrief) => validatePortalReach({ ...candidate, blockers: content.walls });
  const failedBefore = new Set(reach(brief).failures.map(failure => failure.portal));
  const siteOn = (cells: readonly Cell[]) => content.sites.find(site => {
    const footprint = 'table' in site && site.kind ? containerFootprint(site.kind, site.turn) : { hx: 0, hy: 0 };
    return cells.some(c => site.x + footprint.hx >= c.x * size && site.x - footprint.hx < (c.x + 1) * size
      && site.y + footprint.hy >= c.y * size && site.y - footprint.hy < (c.y + 1) * size);
  });
  const accepted: typeof offers = [];
  let prepared: ReturnType<typeof prepareDelegation> | null = null;
  for (const offer of offers) {
    const site = siteOn(offer.cells);
    if (site) {
      const what = 'table' in site ? `Loot site${site.id ? ` ${site.id}` : ''}` : `Core site ${site.kind}`;
      rejected.push({ cells: offer.cells, reason: `${what} at ${site.x},${site.y} sits on the relinquished cells.` });
      continue;
    }
    let next: ReturnType<typeof prepareDelegation>;
    try {
      next = prepareDelegation(brief, [...accepted, offer], { receiving: () => null, blockers: content.blockers });
    } catch (error) {
      // Geometry that already breaks the brief's own clear margins refuses every handoff.
      rejected.push({ cells: offer.cells, reason: named((error as Error).message, offer.key) });
      continue;
    }
    const refusal = next.rejected.find(entry => entry.key === offer.key);
    if (refusal) { rejected.push({ cells: offer.cells, reason: named(refusal.reason, offer.key) }); continue; }
    // Acceptance is monotonic: a group that would displace one already accepted is refused instead.
    const displaced = next.rejected.find(entry => accepted.some(earlier => earlier.key === entry.key));
    if (displaced) {
      rejected.push({ cells: offer.cells, reason: `Handing them off too would refuse cells already handed off: ${named(displaced.reason, displaced.key)}` });
      continue;
    }
    // Preparation proves the crossing is clear; the retained routes through the fill's walls are checked here.
    const check = reach(next.retained), broken = check.failures.filter(failure => !failedBefore.has(failure.portal));
    if (broken.length || (check.errors.length && !check.failures.length)) {
      const failure = broken[0];
      rejected.push({ cells: offer.cells, reason: failure
        ? `Handing them off would leave ${portalName(failure.portal)} ${failure.reason === 'divided' ? 'divided' : 'unreachable'} in the retained brief.`
        : `The retained brief could not be checked: ${check.errors[0]}` });
      continue;
    }
    accepted.push(offer);
    prepared = next;
  }
  return {
    // The new seam is classified like the rest of the authored perimeter: unstated segments are weak hints.
    retained: prepared ? coveredBrief(prepared.retained) : structuredClone(brief),
    handoff: {
      children: prepared ? prepared.children.map(child => ({ key: child.key, cells: child.brief.cells })) : [],
      crossings: prepared ? prepared.crossings : [],
      rejected,
    },
  };
}

/** The name a new reference gives its only fill. */
export const FIRST_FILL_NAME = 'Fill 1';

/** An empty fill. */
export function createAuthoredFill(name = FIRST_FILL_NAME, note = ''): AuthoredFill {
  return { name, note, placeables: [], polygons: [] };
}

/**
 * A copy of the brief whose perimeter is all portals and hints (#1752): a segment it leaves
 * unstated becomes a weak hint, as an unstated seam does at runtime.
 */
export function coveredBrief(brief: RegionBrief): RegionBrief {
  const copy = structuredClone(brief), hints = perimeterHints(copy);
  if (hints.length) copy.hints = hints; else delete copy.hints;
  return copy;
}

/** How many of the brief's perimeter segments are neither a portal nor a hint. */
function unclassifiedSegments(brief: RegionBrief): number {
  const segments = (run: { axis: 'h' | 'v'; x: number; y: number; length: number }) =>
    Array.from({ length: run.length }, (_, i) => run.axis === 'h' ? `h:${run.x + i},${run.y}` : `v:${run.x},${run.y + i}`);
  const stated = new Set((brief.hints ?? []).flatMap(segments));
  return perimeterHints(brief).flatMap(segments).filter(segment => !stated.has(segment)).length;
}

/** Create an editable reference seeded from a region brief, with one empty fill. Its perimeter is covered. */
export function createAuthoredReference(brief: RegionBrief, notes = '', bodyProfile?: 'live' | 'cell'): AuthoredRegionReference {
  return {
    version: AUTHORED_REFERENCE_VERSION,
    brief: coveredBrief(brief),
    ...(bodyProfile ? { bodyProfile } : {}),
    notes,
    fills: [createAuthoredFill()],
  };
}

/** Import a built region as one fill, without rebuilding or flattening its generated templates. */
export function importBuiltRegion(result: CompiledAuthoredReference['result'], bodyProfile?: 'live' | 'cell'): AuthoredRegionReference {
  const doc = createAuthoredReference(result.brief, '', bodyProfile ?? result.bodyProfile);
  // An element that is only light becomes lights to edit. Light on something that stands stays with it until the author takes it off.
  const lights: AuthoredLight[] = [], elements: AuthoredElement[] = [];
  result.elements.forEach((element, index) => {
    const lifted = liftLights(element, i => `light-${lights.length + i + 1}`);
    if (lifted.element) elements.push({ id: `element-${index + 1}`, element: structuredClone(element) });
    else lights.push(...structuredClone(lifted.lights));
  });
  Object.assign(doc.fills[0]!, {
    elements,
    ...(lights.length ? { lights } : {}),
    loot: structuredClone(result.loot),
    coreElements: structuredClone(result.coreElements),
  });
  return doc;
}

/** The fill with this name, or the first fill when no name is given. Throws when there is none. */
export function authoredFill(doc: AuthoredRegionReference, name?: string): AuthoredFill {
  const fill = name === undefined ? doc.fills[0] : doc.fills.find(candidate => candidate.name === name);
  if (!fill) throw new Error(name === undefined ? 'The reference has no fill.' : `The reference has no fill named ${name}.`);
  return fill;
}

/** Type guard for candidate `authored-region-2` JSON payloads. */
export function isAuthoredReference(data: unknown): data is AuthoredRegionReference {
  return Boolean(data && typeof data === 'object' && !Array.isArray(data)
    && (data as { version?: unknown }).version === AUTHORED_REFERENCE_VERSION);
}

function isWholeCell(cell: unknown): cell is Cell {
  return Boolean(cell && typeof cell === 'object' && !Array.isArray(cell)
    && Number.isSafeInteger((cell as Cell).x) && Number.isSafeInteger((cell as Cell).y));
}

function isFinitePoint(point: unknown): point is Vec2 {
  return Boolean(point && typeof point === 'object' && !Array.isArray(point)
    && Number.isFinite((point as Vec2).x) && Number.isFinite((point as Vec2).y));
}

/** Validate an unknown value against the `authored-region-2` contract. */
export function authoredReferenceErrors(doc: unknown): string[] {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['Authored reference must be an object.'];
  const record = doc as Record<string, unknown>;
  const errors: string[] = [];

  if (record.version !== AUTHORED_REFERENCE_VERSION) {
    errors.push(`Expected version ${AUTHORED_REFERENCE_VERSION}.`);
  }
  const brief = record.brief as RegionBrief;
  const bErrors = briefErrors(brief);
  errors.push(...bErrors);
  if (!bErrors.length) {
    const unclassified = unclassifiedSegments(brief);
    if (unclassified) errors.push(`The brief leaves ${unclassified} perimeter segments neither portal nor hint; each must be one (#1752).`);
  }
  if (record.bodyProfile !== undefined && record.bodyProfile !== 'live' && record.bodyProfile !== 'cell') {
    errors.push('Authored reference bodyProfile must be "live" or "cell".');
  }
  if (typeof record.notes !== 'string') errors.push('Authored reference notes must be a string.');
  if (!Array.isArray(record.fills) || !record.fills.length) {
    errors.push('Authored reference fills must be a non-empty array.');
    return errors;
  }
  const owned = bErrors.length ? null : new Set(brief.cells.map(c => `${c.x},${c.y}`));
  const names = new Set<string>();
  record.fills.forEach((entry, index) => {
    const name = entry && typeof entry === 'object' && !Array.isArray(entry) ? (entry as Record<string, unknown>).name : undefined;
    const label = typeof name === 'string' && name.trim() ? `Fill ${name}` : `Fill[${index}]`;
    if (typeof name !== 'string' || !name.trim()) errors.push(`${label} name must be a non-empty string.`);
    else if (names.has(name)) errors.push(`Duplicate fill name ${name}.`);
    else names.add(name);
    errors.push(...fillErrors(entry, owned).map(error => `${label}: ${error}`));
  });
  return errors;
}

/** Why one fill is malformed. `owned` holds the brief's cells, or null when the brief is invalid. */
function fillErrors(entry: unknown, owned: ReadonlySet<string> | null): string[] {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return ['A fill must be an object.'];
  const record = entry as Record<string, unknown>;
  const errors: string[] = [];
  if (typeof record.note !== 'string') errors.push('Fill note must be a string.');
  if (record.portalPromiseBroken !== undefined && (!Array.isArray(record.portalPromiseBroken)
    || !record.portalPromiseBroken.length || record.portalPromiseBroken.some(text => typeof text !== 'string'))) {
    errors.push('Fill portalPromiseBroken must be a non-empty array of strings when present.');
  }
  if (record.relinquished !== undefined) {
    if (!Array.isArray(record.relinquished)) {
      errors.push('Fill relinquished must be a cell list when present.');
    } else {
      const seen = new Set<string>();
      for (const cell of record.relinquished) {
        if (!isWholeCell(cell)) { errors.push('Relinquished cells need integer x and y.'); continue; }
        const key = `${cell.x},${cell.y}`;
        if (seen.has(key)) errors.push(`Relinquished cell ${key} is listed twice.`);
        else if (owned && !owned.has(key)) errors.push(`Relinquished cell ${key} is outside the brief.`);
        seen.add(key);
      }
    }
  }

  const ids = new Set<string>();
  const registerId = (id: unknown, label: string) => {
    if (typeof id !== 'string' || !id.trim()) {
      errors.push(`${label} id must be a non-empty string.`);
      return;
    }
    if (ids.has(id)) errors.push(`Duplicate authored item id ${id}.`);
    ids.add(id);
  };

  if (!Array.isArray(record.placeables)) {
    errors.push('Fill placeables must be an array.');
  } else {
    record.placeables.forEach((entry, index) => {
      const label = `Placeable[${index}]`;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push(`${label} must be an object.`);
        return;
      }
      const item = entry as Record<string, unknown>;
      registerId(item.id, label);
      if (typeof item.placeableId !== 'string' || !Object.hasOwn(PLACEABLES, item.placeableId)) {
        errors.push(`${label} references unknown placeable ${String(item.placeableId)}.`);
      } else {
        errors.push(...placeableErrors(PLACEABLES[item.placeableId]!, item.params));
      }
      if (!isWholeCell(item.cell)) errors.push(`${label} cell must have integer x and y.`);
      if (item.note !== undefined && typeof item.note !== 'string') {
        errors.push(`${label} note must be a string.`);
      }
    });
  }

  if (!Array.isArray(record.polygons)) {
    errors.push('Fill polygons must be an array.');
  } else {
    record.polygons.forEach((entry, index) => {
      const label = `Polygon[${index}]`;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push(`${label} must be an object.`);
        return;
      }
      const poly = entry as Record<string, unknown>;
      registerId(poly.id, label);
      const pointsValid = Array.isArray(poly.points) && poly.points.length >= 3 && poly.points.every(isFinitePoint);
      if (!pointsValid) errors.push(`${label} needs at least 3 finite points.`);
      if (typeof poly.kind !== 'string' || !AUTHORED_OBSTACLE_KINDS.includes(poly.kind as ObstacleKind)) {
        errors.push(`${label} has invalid obstacle kind ${String(poly.kind)}.`);
      }
      if (poly.note !== undefined && typeof poly.note !== 'string') {
        errors.push(`${label} note must be a string.`);
      }
      if (poly.appearance !== undefined && (!poly.appearance || typeof poly.appearance !== 'object' || Array.isArray(poly.appearance))) {
        errors.push(`${label} appearance must be an object when present.`);
      }
    });
  }

  if (record.lights !== undefined) {
    if (!Array.isArray(record.lights)) errors.push('Fill lights must be an array when present.');
    else record.lights.forEach((entry, index) => {
      const label = `Light[${index}]`;
      errors.push(...authoredLightErrors(entry, label));
      if (entry && typeof entry === 'object') registerId((entry as Record<string, unknown>).id, label);
    });
  }

  if (record.runs !== undefined) {
    if (!Array.isArray(record.runs)) {
      errors.push('Fill runs must be an array when present.');
    } else {
      record.runs.forEach((entry, index) => {
        const label = `Run[${index}]`;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`${label} must be an object.`);
          return;
        }
        registerId((entry as Record<string, unknown>).id, label);
        errors.push(...authoredRunErrors(entry as Record<string, unknown>, label, AUTHORED_OBSTACLE_KINDS));
      });
    }
  }

  if (record.elements !== undefined) {
    if (!Array.isArray(record.elements)) {
      errors.push('Fill elements must be an array when present.');
    } else {
      record.elements.forEach((entry, index) => {
        const label = `Element[${index}]`;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`${label} must be an object.`);
          return;
        }
        const item = entry as Record<string, unknown>;
        registerId(item.id, label);
        if (item.note !== undefined && typeof item.note !== 'string') errors.push(`${label} note must be a string.`);
        const element = item.element as RegionElement | undefined;
        if (!element || typeof element !== 'object' || typeof element.label !== 'string'
          || !isFinitePoint(element) || !element.template || typeof element.template !== 'object'
          || !Number.isFinite(element.template.w) || !Number.isFinite(element.template.h)
          || !Array.isArray(element.template.parts)) {
          errors.push(`${label} must contain an element with a label, finite position, and template.`);
          return;
        }
        for (const part of element.template.parts) {
          if (!part || typeof part !== 'object') {
            errors.push(`${label} has an invalid part.`);
          } else if (part.part === 'obstacle') {
            const shape = part.shape;
            if (!shape || typeof shape !== 'object' || (shape.kind === 'polygon' && (!Array.isArray(shape.points) || !shape.points.every(isFinitePoint)))
              || !validShape(shape) || !AUTHORED_OBSTACLE_KINDS.includes(part.kind)) {
              errors.push(`${label} has an invalid obstacle.`);
            }
            if (part.turn !== undefined && ![0, 1, 2, 3].includes(part.turn)) errors.push(`${label} obstacle turn must be 0, 1, 2 or 3.`);
          } else if (part.part === 'gate' || part.part === 'reserve') {
            if (!isFinitePoint(part) || !Number.isFinite(part.w) || !Number.isFinite(part.h)) errors.push(`${label} has an invalid ${part.part}.`);
          } else if (part.part === 'spot') {
            if (!isFinitePoint(part)) errors.push(`${label} has an invalid spot.`);
          } else if (part.part === 'prop') {
            if (!isFinitePoint(part) || (part.profile !== 'crate' && part.profile !== 'explosive-barrel')
              || (part.angle !== undefined && !Number.isFinite(part.angle))) {
              errors.push(`${label} has an invalid prop.`);
            }
          } else {
            errors.push(`${label} has an invalid part kind.`);
          }
        }
      });
    }
  }

  if (record.loot !== undefined) {
    if (!Array.isArray(record.loot)) {
      errors.push('Fill loot must be an array when present.');
    } else {
      record.loot.forEach((entry, index) => {
        const label = `Loot[${index}]`;
        const site = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry as Record<string, unknown> : null;
        if (!site || !isFinitePoint(site) || typeof site.table !== 'string' || !site.table) {
          errors.push(`${label} must have finite x, y and a non-empty table.`);
          return;
        }
        if (site.id !== undefined && typeof site.id !== 'string') errors.push(`${label} id must be a string.`);
        if (site.labels !== undefined && (!Array.isArray(site.labels) || !site.labels.every(l => typeof l === 'string'))) {
          errors.push(`${label} labels must be a string array.`);
        }
        if (site.kind !== undefined && (typeof site.kind !== 'string' || !Object.hasOwn(CONTAINER_FOOTPRINTS, site.kind))) {
          errors.push(`${label} has invalid container kind ${String(site.kind)}.`);
        }
        if (site.turn !== undefined && (site.kind === undefined || ![1, 2, 3].includes(site.turn as number))) {
          errors.push(`${label} turn must be 1, 2 or 3 on a container; leave it out for no turn.`);
        }
      });
    }
  }
  if (record.coreElements !== undefined) {
    if (!Array.isArray(record.coreElements)) {
      errors.push('Fill coreElements must be an array when present.');
    } else {
      record.coreElements.forEach((entry, index) => {
        const label = `CoreElement[${index}]`;
        const site = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry as Record<string, unknown> : null;
        if (!site || !isFinitePoint(site) || typeof site.kind !== 'string'
          || !AUTHORED_SITE_KINDS.includes(site.kind as SiteKind)) {
          errors.push(`${label} must have finite x, y and a valid site kind.`);
        }
      });
    }
  }

  if (record.groups !== undefined) {
    if (!Array.isArray(record.groups)) {
      errors.push('Fill groups must be an array when present.');
    } else {
      const members = new Set<string | number>();
      record.groups.forEach((group, index) => {
        if (!Array.isArray(group) || group.length < 2) {
          errors.push(`Group[${index}] must contain at least two item IDs.`);
          return;
        }
        for (const member of group) {
          const exists = typeof member === 'string' ? ids.has(member)
            : typeof member === 'number' && Number.isSafeInteger(member) && member !== 0
              && (member > 0
                ? Array.isArray(record.loot) && member <= record.loot.length
                : Array.isArray(record.coreElements) && -member <= record.coreElements.length);
          if (!exists) {
            errors.push(`Group[${index}] references an invalid item ID.`);
          } else if (members.has(member)) {
            errors.push(`Group[${index}] repeats item ID ${String(member)}.`);
          } else {
            members.add(member);
          }
        }
      });
    }
  }

  return errors;
}

/**
 * Compile one fill of an `authored-region-2` reference (the first unless `fillName` names
 * another) into a playable `region-2` result, keeping any building traces and non-fatal item
 * warnings separate from the raw authored document.
 */
export function compileAuthoredReference(doc: AuthoredRegionReference, fillName?: string): CompiledAuthoredReference {
  const bErrors = briefErrors(doc.brief);
  if (bErrors.length) throw new Error(`Invalid brief: ${bErrors.join(' ')}`);
  const fill = authoredFill(doc, fillName);

  const cellSize = doc.brief.cellSize;
  const elements: RegionElement[] = structuredClone((fill.elements ?? []).map(item => item.element));
  const warnings: string[] = [];
  const traces: BuildingTrace[] = [];

  for (const item of fill.placeables) {
    const placed = buildPlaceable(item.placeableId, item.params, cellSize);
    if ('refused' in placed) {
      warnings.push(`${item.id} (${item.placeableId}): ${placed.refused}`);
      continue;
    }
    elements.push(...placedElements(placed, item.id, item.cell.x, item.cell.y, cellSize));
    const details = placed.details as Record<string, unknown> | undefined;
    if (details && typeof details === 'object' && 'design' in details && 'allocation' in details && 'realization' in details) {
      traces.push({
        label: item.id,
        origin: { x: item.cell.x * cellSize, y: item.cell.y * cellSize },
        cellSize,
        design: details.design as BuildingDesign,
        allocation: details.allocation as BuildingAllocation,
        realization: details.realization as BuildingRealization,
      });
    }
  }

  for (const poly of fill.polygons) {
    const pieces = convexPieces([poly.points]).filter(validShape);
    if (!pieces.length) {
      warnings.push(`${poly.id}: polygon is degenerate and produced no convex pieces.`);
      continue;
    }
    let maxX = 0;
    let maxY = 0;
    for (const piece of pieces) {
      const box = bounds(piece);
      maxX = Math.max(maxX, box.x + box.w);
      maxY = Math.max(maxY, box.y + box.h);
    }
    const appearance = obstacleAppearance(poly.appearance);
    elements.push({
      label: poly.id,
      x: 0,
      y: 0,
      template: {
        w: maxX,
        h: maxY,
        parts: pieces.map(shape => ({ part: 'obstacle' as const, shape, kind: poly.kind, ...(appearance ? { appearance } : {}) })),
        // The outline keeps the authored polygon whole through convex decomposition.
        ...(poly.appearance
          ? { appearance: { outlines: [{ id: poly.id, closed: true, points: structuredClone(poly.points), ...appearanceChoice(poly.appearance) }] } }
          : {}),
      },
    });
  }

  for (const run of fill.runs ?? []) elements.push(compileRun(run, cellSize));
  elements.push(...compileLights(fill.lights ?? []));

  // Unknown names warn rather than refuse: the renderer draws them plain, and Author mode marks them.
  for (const element of elements) {
    warnings.push(...appearanceNameIssues(element.template.appearance, `${element.label}.appearance`));
    element.template.parts.forEach((part, i) => {
      if (part.part === 'obstacle') warnings.push(...appearanceNameIssues(part.appearance, `${element.label}.parts[${i}].appearance`));
    });
  }

  // The fill's own relinquished cells decide the brief it keeps; its geometry is the back pressure.
  let brief = doc.brief, handoff: AuthoredHandoff | undefined;
  if (fill.relinquished?.length) {
    ({ retained: brief, handoff } = prepareFillHandoff(doc.brief, fill.relinquished, {
      blockers: elements.flatMap(element => elementShapes(element, true)),
      walls: elements.flatMap(element => elementShapes(element)),
      sites: [...fill.loot ?? [], ...fill.coreElements ?? []],
    }));
    for (const { cells, reason } of handoff.rejected) {
      warnings.push(`Relinquished cells kept (${cells.length} from ${cells[0]!.x},${cells[0]!.y}): ${reason}`);
    }
  }

  const result: CompiledAuthoredReference['result'] = builtRegion(
    brief,
    elements,
    structuredClone(fill.loot ?? []),
    structuredClone(fill.coreElements ?? []),
    { authoredPlaceables: fill.placeables.length, authoredPolygons: fill.polygons.length, ...(fill.runs?.length ? { authoredRuns: fill.runs.length } : {}), ...(fill.lights?.length ? { authoredLights: fill.lights.length } : {}) },
  );
  if (doc.bodyProfile !== undefined) result.bodyProfile = doc.bodyProfile;
  return { result, warnings, traces, ...(handoff ? { handoff } : {}) };
}

function sameParams(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

/**
 * Rotate a placeable's parameter object by a quarter turn via its descriptor's `rotate`
 * hook. Returns `null` if the placeable cannot rotate, is invariant, or fails validation.
 */
export function rotatePlaceableParams(placeable: Placeable<any, unknown>, params: Record<string, unknown>): Record<string, unknown> | null {
  if (!placeable.rotate) return null;
  const next = placeable.rotate(params) as Record<string, unknown>;
  if (!next || typeof next !== 'object' || sameParams(params, next)) return null;
  if (placeableErrors(placeable, next).length) return null;
  return next;
}
