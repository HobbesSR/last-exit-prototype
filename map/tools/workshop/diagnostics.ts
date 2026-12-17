import { discoverCordWitness } from '../../micro/cord-witness.ts';
import { measureFill } from '../../micro/fill.ts';
import { createAccessMask, elementShapes, findRegionRoute, shapesOverlap } from '../../micro/geometry.ts';
import { validateFillConstraints } from '../../micro/margins.ts';
import { microMetrics } from '../../micro/metrics.ts';
import { portalStands, validatePortalReach } from '../../micro/portals.ts';
import type { PortalReachResult } from '../../micro/portals.ts';
import type { BuildingTrace } from '../../micro/building/trace.ts';
import type { BuiltRegion, RegionBrief } from '../../micro/types.ts';
import { bounds, rect } from '../../../shared/shape.ts';
import type { Vec2 } from '../../../shared/types.ts';
import type {
  DiagnosticOutcome,
  LootReachItem,
  OwnershipSummary,
  PortalSearchSummary,
  RouteMetric,
  WorkshopDiagnostics,
} from './types.ts';

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function polylineLength(points: readonly Vec2[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) len += dist(points[i - 1]!, points[i]!);
  return len;
}

function toPortalSummary(mode: 'grid' | 'thorough', res: PortalReachResult): PortalSearchSummary {
  return {
    mode,
    valid: res.valid,
    errors: [...res.errors],
    failures: res.failures.map((f) => ({ portal: f.portal, reason: f.reason, points: f.points })),
    meshBuilds: res.meshBuilds,
    joins: res.joins,
  };
}

function routeMetricsFrom(res: PortalReachResult): RouteMetric[] {
  return res.routes.map((route) => {
    const pts = route.points;
    const directDistance = pts.length >= 2 ? dist(pts[0]!, pts[pts.length - 1]!) : 0;
    const routeLength = pts.length >= 2 ? polylineLength(pts) : 0;
    const detourRatio = directDistance > 1e-6 ? Number((routeLength / directDistance).toFixed(4)) : 1;
    // Match join search method if available
    const join = res.joins.find((j) =>
      pts.length >= 2 &&
      Math.hypot(j.from.x - pts[0]!.x, j.from.y - pts[0]!.y) < 1e-3 &&
      Math.hypot(j.to.x - pts[pts.length - 1]!.x, j.to.y - pts[pts.length - 1]!.y) < 1e-3,
    );
    return {
      from: route.from,
      to: route.to,
      search: join?.search ?? (pts.length === 2 ? 'direct' : 'grid'),
      directDistance: Number(directDistance.toFixed(2)),
      routeLength: Number(routeLength.toFixed(2)),
      detourRatio,
      points: pts,
    };
  });
}

function measureOwnership(brief: RegionBrief, built: BuiltRegion): OwnershipSummary {
  const cellSize = brief.cellSize;
  const owned = new Set(brief.cells.map((c) => `${c.x},${c.y}`));
  let outOfBoundsElements = 0;
  const delegatedChildren: Record<string, number> = {};

  for (const el of built.elements) {
    // Elements delegated to child builders carry a prefix like "child:..." or "lot-...:..." or "hut-..."
    const label = el.label ?? '';
    const colon = label.indexOf(':');
    if (colon > 0) {
      const prefix = label.slice(0, colon);
      delegatedChildren[prefix] = (delegatedChildren[prefix] ?? 0) + 1;
    }
    const shapes = elementShapes(el, true);
    let outside = false;
    for (const s of shapes) {
      const b = bounds(s);
      const eps = 1e-3;
      const cx0 = Math.floor((b.x + eps) / cellSize);
      const cy0 = Math.floor((b.y + eps) / cellSize);
      const cx1 = Math.floor((b.x + Math.max(eps, b.w - eps)) / cellSize);
      const cy1 = Math.floor((b.y + Math.max(eps, b.h - eps)) / cellSize);
      for (let cy = cy0; cy <= cy1 && !outside; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          if (owned.has(`${cx},${cy}`)) continue;
          const cellRect = rect(cx * cellSize, cy * cellSize, cellSize, cellSize);
          if (shapesOverlap(s, cellRect)) {
            outside = true;
            break;
          }
        }
      }
      if (outside) break;
    }
    if (outside) outOfBoundsElements++;
  }

  const relinquished = built.relinquished ?? [];
  const relinquishedCells = relinquished.reduce((sum, r) => sum + r.cells.length, 0);

  return {
    elements: built.elements.length,
    outOfBoundsElements,
    relinquishedTransfers: relinquished.length,
    relinquishedCells,
    delegatedChildren,
  };
}

/**
 * Independent workshop diagnostics for a built region (#1977).
 * Runs fill constraints, sampled portal reach, thorough SDK fallback on misses,
 * route length vs direct distance, ownership/delegation summary, and loot reachability.
 * Builder attestation (if present) is reported separately (#1971).
 */
export function diagnoseWorkshopRegion(brief: RegionBrief, built: BuiltRegion): WorkshopDiagnostics {
  const start = performance.now();
  const blockers = built.elements.flatMap((e) => elementShapes(e));
  const placed = built.elements.flatMap((e) => elementShapes(e, true));

  const fillErrors = validateFillConstraints(brief, placed);
  const fill = measureFill(brief, built.elements);
  const freeShare = fill.cells > 0 ? Number((fill.freeCells / fill.cells).toFixed(4)) : 0;

  const sampledRes = validatePortalReach({ ...brief, blockers }, { search: 'grid' });
  const sampled = toPortalSummary('grid', sampledRes);

  let thoroughRes: PortalReachResult | undefined;
  let thorough: PortalSearchSummary | undefined;
  let cordWitnessRecovered = false;
  let outcome: DiagnosticOutcome;

  if (sampledRes.valid) {
    outcome = fillErrors.length > 0 ? 'confirmed_failure' : 'pass';
  } else {
    const hasStructural = sampledRes.failures.some((f) => f.reason !== 'unreachable') ||
      sampledRes.failures.length !== sampledRes.errors.length;
    if (hasStructural) {
      outcome = 'confirmed_failure';
    } else {
      thoroughRes = validatePortalReach({ ...brief, blockers }, { search: 'thorough' });
      thorough = toPortalSummary('thorough', thoroughRes);
      if (thoroughRes.valid) {
        outcome = fillErrors.length > 0 ? 'confirmed_failure' : 'recovered';
      } else {
        const thoroughStructural = thoroughRes.failures.some((f) => f.reason !== 'unreachable') ||
          thoroughRes.failures.length !== thoroughRes.errors.length;
        if (!thoroughStructural) {
          const empty = discoverCordWitness(brief, []);
          if (empty.ok && discoverCordWitness(brief, blockers, [], empty.witness).ok) {
            cordWitnessRecovered = true;
            outcome = fillErrors.length > 0 ? 'confirmed_failure' : 'recovered';
          } else {
            outcome = 'inconclusive';
          }
        } else {
          outcome = 'confirmed_failure';
        }
      }
    }
  }

  const effectiveReach = thoroughRes ?? sampledRes;
  const routeItems = routeMetricsFrom(effectiveReach);
  const totalRouteLength = Number(routeItems.reduce((s, r) => s + r.routeLength, 0).toFixed(2));
  const totalDirectDistance = Number(routeItems.reduce((s, r) => s + r.directDistance, 0).toFixed(2));
  const maxDetourRatio = routeItems.length
    ? Number(Math.max(...routeItems.map((r) => r.detourRatio)).toFixed(4))
    : 1;
  const meanDetourRatio = routeItems.length
    ? Number((routeItems.reduce((s, r) => s + r.detourRatio, 0) / routeItems.length).toFixed(4))
    : 1;

  // Entrances & stands
  let stands: ReturnType<typeof portalStands> = [];
  try {
    stands = portalStands(brief);
  } catch {
    stands = [];
  }
  const totalStands = stands.reduce((s, p) => s + p.points.length, 0);
  const failedPortals = effectiveReach.valid && !cordWitnessRecovered
    ? []
    : (cordWitnessRecovered ? [] : effectiveReach.failures.map((f) => f.portal));

  // Loot reachability from first available portal stand (contestant clearance)
  const accessMask = createAccessMask(brief);
  const contestantRadius = microMetrics({ cellSize: brief.cellSize, bodyProfile: 'cell' }).clearance.contestant;
  const anchor = stands.find((s) => s.points.length > 0)?.points[0] ?? null;
  const lootSites: LootReachItem[] = built.loot.map((site, index) => {
    const kind = 'kind' in site && typeof site.kind === 'string' ? site.kind : 'supply';
    const reachable = !anchor ? true : findRegionRoute(accessMask, blockers, anchor, { x: site.x, y: site.y }, contestantRadius) !== null;
    return { index, kind, x: Number(site.x.toFixed(1)), y: Number(site.y.toFixed(1)), reachable };
  });
  const lootReachable = lootSites.filter((s) => s.reachable).length;

  const ownership = measureOwnership(brief, built);
  const attestation = (built as unknown as Record<string, unknown>).attestation ?? null;
  const valid = outcome === 'pass' || outcome === 'recovered';

  return {
    outcome,
    valid,
    attestation,
    sampled,
    ...(thorough ? { thorough } : {}),
    ...(cordWitnessRecovered ? { cordWitnessRecovered: true } : {}),
    fillErrors,
    fill,
    freeShare,
    ownership,
    routes: {
      count: routeItems.length,
      maxDetourRatio,
      meanDetourRatio,
      totalRouteLength,
      totalDirectDistance,
      items: routeItems,
    },
    entrances: {
      totalPortals: brief.portals.length,
      totalStands,
      failedPortals,
    },
    loot: {
      total: lootSites.length,
      reachable: lootReachable,
      unreachable: lootSites.length - lootReachable,
      sites: lootSites,
    },
    checkMs: Number((performance.now() - start).toFixed(2)),
  };
}

export interface InspectTarget {
  kind: 'error' | 'route' | 'placement' | 'child';
  index?: number;
  id?: string;
  from?: string;
  to?: string;
}

/** Targeted inspection of one error, route, placement, or delegated child, with opt-in traces. */
export function inspectBuiltCase(
  built: BuiltRegion,
  diagnostics: WorkshopDiagnostics,
  target: InspectTarget,
  traces?: BuildingTrace[],
): Record<string, unknown> {
  if (target.kind === 'error') {
    const allErrors = [
      ...diagnostics.fillErrors.map((msg) => ({ source: 'fill', message: msg })),
      ...diagnostics.sampled.errors.map((msg, i) => ({
        source: 'portal-sampled',
        message: msg,
        failure: diagnostics.sampled.failures[i] ?? null,
      })),
      ...(diagnostics.thorough?.errors.map((msg, i) => ({
        source: 'portal-thorough',
        message: msg,
        failure: diagnostics.thorough?.failures[i] ?? null,
      })) ?? []),
    ];
    const picked = target.index !== undefined ? allErrors[target.index] ?? null : allErrors;
    return {
      target,
      outcome: diagnostics.outcome,
      attestation: diagnostics.attestation,
      errorCount: allErrors.length,
      result: picked,
      ...(traces ? { traces } : {}),
    };
  }
  if (target.kind === 'route') {
    const items = diagnostics.routes.items;
    let picked: RouteMetric | RouteMetric[] | null = items;
    if (target.from || target.to) {
      picked = items.filter((r) =>
        (!target.from || r.from === target.from) && (!target.to || r.to === target.to),
      );
    } else if (target.index !== undefined) {
      picked = items[target.index] ?? null;
    }
    return {
      target,
      outcome: diagnostics.outcome,
      sampledValid: diagnostics.sampled.valid,
      thoroughValid: diagnostics.thorough?.valid,
      recoveredByThorough: diagnostics.outcome === 'recovered',
      route: picked,
      sampledFailures: diagnostics.sampled.failures,
      thoroughFailures: diagnostics.thorough?.failures ?? [],
    };
  }
  if (target.kind === 'placement') {
    let elements = built.elements.map((el, index) => ({
      index,
      label: el.label ?? null,
      x: el.x,
      y: el.y,
      parts: el.template.parts?.length ?? 0,
      partKinds: [...new Set((el.template.parts ?? []).map((p) => p.part))],
    }));
    if (target.index !== undefined) {
      elements = elements[target.index] ? [elements[target.index]!] : [];
    } else if (target.id !== undefined) {
      elements = elements.filter((e) => e.label?.includes(target.id!) || e.partKinds.includes(target.id! as never));
    }
    return {
      target,
      totalElements: built.elements.length,
      matched: elements.slice(0, 50),
      ...(traces ? { traces } : {}),
    };
  }
  // target.kind === 'child'
  const relinquished = (built.relinquished ?? []).map((r, index) => ({
    index,
    from: r.from,
    to: r.to,
    cellCount: r.cells.length,
  }));
  const childElements = target.id
    ? built.elements.filter((e) => e.label?.startsWith(`${target.id}:`)).map((e, i) => ({
      index: i, label: e.label, x: e.x, y: e.y,
    }))
    : undefined;
  return {
    target,
    ownership: diagnostics.ownership,
    relinquished: target.index !== undefined ? (relinquished[target.index] ?? null) : relinquished,
    ...(childElements ? { childElements: childElements.slice(0, 50) } : {}),
    ...(traces ? { traces } : {}),
  };
}
