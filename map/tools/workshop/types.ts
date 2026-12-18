import type { BuiltRegion, RegionBrief } from '../../micro/types.ts';
import type { PortalJoin, PortalReachFailure } from '../../micro/portals.ts';
import type { FillReport } from '../../micro/fill.ts';
import type { MapExperiments, MapLabState } from '../lab-state.ts';
import type { Vec2 } from '../../../shared/types.ts';

export const WORKSHOP_CASE_VERSION = 'region-workshop-case-1' as const;
export const WORKSHOP_GALLERY_VERSION = 'region-workshop-gallery-1' as const;
export const WORKSHOP_PIN_VERSION = 'region-workshop-pin-1' as const;
export const WORKSHOP_STATE_VERSION = 1 as const;

export type WorkshopSourceKind = 'synthetic' | 'map' | 'cache' | 'file';

export interface ShapeStats {
  cells: number;
  width: number;
  height: number;
  rectangularity: number;
  holes: number;
  portals: number;
  isIrregular: boolean;
  hasHoles: boolean;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface CaseProvenance {
  sourceKind: WorkshopSourceKind;
  preset?: string;
  mapSeed?: string;
  mapParams?: Record<string, unknown>;
  experiments?: MapExperiments;
  regionId?: string;
  cacheDir?: string;
  cacheMapKey?: string;
  filePath?: string;
  gitCommit?: string;
  regionTypesVersion: string;
  capturedAt: string;
}

export interface WorkshopCase {
  id: string;
  label: string;
  brief: RegionBrief;
  seed: number;
  parameters: Record<string, string | number | boolean>;
  pilotSettings?: MapExperiments;
  scale: {
    cellSize: number;
    bodyProfile: 'cell' | 'live';
  };
  provenance: CaseProvenance;
  shapeStats: ShapeStats;
  /** Optional neighboring regions captured from the source map for visual context without regenerating the map. */
  neighbors?: BuiltRegion[];
  /** Optional Map Lab state when the case came from a generated map. */
  mapState?: MapLabState;
}

export interface WorkshopFilter {
  type?: string | string[];
  minCells?: number;
  maxCells?: number;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  irregular?: boolean;
  hasHoles?: boolean;
  minHoles?: number;
  maxHoles?: number;
  minPortals?: number;
  maxPortals?: number;
  parameters?: Record<string, string | number | boolean>;
}

export interface DiscoveryCoverage {
  totalScanned: number;
  matched: number;
  selected: number;
  byType: Record<string, number>;
  bySource: Record<string, number>;
  byShape: { rectangle: number; irregular: number };
  byHoles: { withHoles: number; withoutHoles: number };
  byPortals: Record<string, number>;
  bySizeBucket: { tiny: number; small: number; medium: number; large: number };
}

export interface WorkshopGallery {
  version: typeof WORKSHOP_GALLERY_VERSION;
  name: string;
  createdAt: string;
  filter?: WorkshopFilter;
  coverage: DiscoveryCoverage;
  cases: WorkshopCase[];
}

export type DiagnosticOutcome = 'pass' | 'recovered' | 'confirmed_failure' | 'inconclusive' | 'error';

export interface RouteMetric {
  from: string;
  to: string;
  search: 'direct' | 'grid' | 'mesh' | 'none';
  directDistance: number;
  routeLength: number;
  detourRatio: number;
  points: Vec2[];
}

export interface PortalSearchSummary {
  mode: 'grid' | 'thorough';
  valid: boolean;
  errors: string[];
  failures: PortalReachFailure[];
  meshBuilds: number;
  joins: PortalJoin[];
}

export interface LootReachItem {
  index: number;
  kind: string;
  x: number;
  y: number;
  reachable: boolean;
}

export interface OwnershipSummary {
  elements: number;
  outOfBoundsElements: number;
  relinquishedTransfers: number;
  relinquishedCells: number;
  delegatedChildren: Record<string, number>;
}

export interface WorkshopDiagnostics {
  outcome: DiagnosticOutcome;
  valid: boolean;
  /** Only a successful builder dispatch verifies the invocation (#1971). */
  attestation: 'verified' | null;
  sampled: PortalSearchSummary;
  thorough?: PortalSearchSummary;
  cordWitnessRecovered?: boolean;
  fillErrors: string[];
  fill: FillReport;
  freeShare: number;
  ownership: OwnershipSummary;
  routes: {
    count: number;
    maxDetourRatio: number;
    meanDetourRatio: number;
    totalRouteLength: number;
    totalDirectDistance: number;
    items: RouteMetric[];
  };
  entrances: {
    totalPortals: number;
    totalStands: number;
    failedPortals: string[];
  };
  loot: {
    total: number;
    reachable: number;
    unreachable: number;
    sites: LootReachItem[];
  };
  checkMs: number;
}

export interface WorkshopCamera {
  x?: number;
  y?: number;
  zoom?: number;
  width?: number;
  height?: number;
}

export interface WorkshopRenderOptions {
  mode: 'none' | 'schematic' | 'diagnostic' | 'production';
  camera?: WorkshopCamera;
  roofs?: boolean;
  canopyFade?: boolean;
  lighting?: boolean;
  fog?: boolean;
  theme?: string;
  scale?: number;
  maxSide?: number;
}

export interface WorkshopCaseMetrics {
  elements: number;
  lootTotal: number;
  lootReachable: number;
  lootUnreachable: number;
  coreElements: number;
  freeShare: number;
  largestFreeArea: number;
  routeCount: number;
  maxDetourRatio: number;
  meanDetourRatio: number;
  totalRouteLength: number;
  relinquishedCells: number;
  delegatedChildren: number;
}

export interface WorkshopCaseSummary {
  caseId: string;
  label: string;
  type: string;
  seed: number;
  status: DiagnosticOutcome;
  valid: boolean;
  briefHash: string;
  contextHash: string;
  resultHash: string | null;
  regionTypesVersion: string;
  sourceFingerprint: string;
  resolvedCamera?: Required<WorkshopCamera>;
  error?: string;
  counts: {
    cells: number;
    portals: number;
    holes: number;
    elements: number;
    loot: Record<string, number>;
    coreElements: Record<string, number>;
    manifest?: Record<string, number>;
    delegatedChildren: Record<string, number>;
  };
  timings: {
    buildMs: number;
    checkMs: number;
    renderMs: number;
    totalMs: number;
  };
  metrics: WorkshopCaseMetrics;
  diagnosticHighlights: {
    outcome: DiagnosticOutcome;
    sampledValid: boolean;
    thoroughValid?: boolean;
    recoveredByThorough: boolean;
    cordWitnessRecovered: boolean;
    fillErrorCount: number;
    failedPortals: string[];
    attestationPresent: boolean;
  };
  artifacts: {
    schematicPng?: string;
    diagnosticPng?: string;
    productionPng?: string;
  };
  links: {
    microLab: string;
    mapLab?: string;
  };
}

export interface WorkshopPinCase {
  caseId: string;
  briefHash: string;
  contextHash: string;
  resultHash: string | null;
  status: DiagnosticOutcome;
  valid: boolean;
  metrics: WorkshopCaseMetrics;
  timings: WorkshopCaseSummary['timings'];
  diagnosticHighlights: WorkshopCaseSummary['diagnosticHighlights'];
  artifacts: WorkshopCaseSummary['artifacts'];
  routes: RouteMetric[];
  renderOptions?: WorkshopRenderOptions;
  resolvedCamera?: Required<WorkshopCamera>;
}

export interface WorkshopPin {
  version: typeof WORKSHOP_PIN_VERSION;
  name: string;
  galleryName: string;
  createdAt: string;
  gitCommit?: string;
  regionTypesVersion: string;
  sourceFingerprint: string;
  renderOptions?: WorkshopRenderOptions;
  cases: Record<string, WorkshopPinCase>;
}

export type CompareRankMetric = 'navigation' | 'detour' | 'fill' | 'elements' | 'loot' | 'buildMs';

export interface WorkshopCaseDiff {
  caseId: string;
  label: string;
  type: string;
  seed: number;
  changed: boolean;
  resultHashChanged: boolean;
  staleBrief: boolean;
  contextDrift: boolean;
  cameraMismatch: boolean;
  beforeStatus: DiagnosticOutcome;
  afterStatus: DiagnosticOutcome;
  isNewFailure: boolean;
  isFixedFailure: boolean;
  rankScore: number;
  rankMetric: CompareRankMetric;
  changedMetrics: Record<string, { before: number; after: number; delta: number }>;
  beforeSummary: WorkshopPinCase;
  afterSummary: WorkshopCaseSummary;
  artifacts: {
    beforePng?: string;
    afterPng?: string;
    contactSheetPng?: string;
  };
}

export interface WorkshopComparison {
  pinName: string;
  comparedAt: string;
  pinSourceFingerprint: string;
  currentSourceFingerprint: string;
  pinRegionTypesVersion: string;
  currentRegionTypesVersion: string;
  codeChanged: boolean;
  unchanged: boolean;
  staleCases: string[];
  contextDriftCases: string[];
  cameraMismatchCases: string[];
  missingInCurrent: string[];
  missingInPin: string[];
  totalCompared: number;
  changedCount: number;
  newFailures: WorkshopCaseDiff[];
  fixedFailures: WorkshopCaseDiff[];
  topChanges: WorkshopCaseDiff[];
  contactSheetPng?: string;
  rankMetric: CompareRankMetric;
}

export interface WorkshopCaseBundle {
  version: typeof WORKSHOP_CASE_VERSION;
  exportedAt: string;
  case: WorkshopCase;
  renderOptions?: WorkshopRenderOptions;
  expected?: {
    briefHash: string;
    contextHash: string;
    resultHash: string | null;
    status: DiagnosticOutcome;
    valid: boolean;
    metrics: WorkshopCaseMetrics;
    regionTypesVersion: string;
    sourceFingerprint: string;
    resolvedCamera?: Required<WorkshopCamera>;
  };
  links: {
    microLab: string;
    mapLab?: string;
  };
}

export interface WorkshopLabState {
  tool: 'region-workshop';
  version: typeof WORKSHOP_STATE_VERSION;
  brief: RegionBrief;
  role?: 'contestant' | 'gladiator';
  caseId?: string;
  label?: string;
  camera?: WorkshopCamera;
  [unknown: string]: unknown;
}
