import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { regionResultContent } from '../../kernel/contract.ts';
import { jsonFragment } from '../../micro/brief-link.ts';
import { REGION_TYPES_VERSION } from '../../micro/region-types.ts';
import type { BuildingTrace } from '../../micro/building/trace.ts';
import type { BuiltRegion, RegionBrief } from '../../micro/types.ts';
import { devOrigin, labLink } from '../dev-origin.mts';
import { inspectBuiltCase } from './diagnostics.ts';
import type { InspectTarget } from './diagnostics.ts';
import { currentGitCommit, discoverCases } from './discover.ts';
import type { DiscoverRequest } from './discover.ts';
import { analyzeBriefShape, syntheticPresetCase } from './presets.ts';
import { composeContactSheet } from './render-schematic.ts';
import type { ContactSheetTile } from './render-schematic.ts';
import { WarmProductionRenderer } from './render-production.mts';
import { computeRendererFingerprint, WarmBuilderWorker } from './worker-host.mts';
import { stableHash } from './worker.mts';
import type {
  CompareRankMetric,
  DiagnosticOutcome,
  WorkshopCamera,
  WorkshopCase,
  WorkshopCaseBundle,
  WorkshopCaseDiff,
  WorkshopCaseMetrics,
  WorkshopCaseSummary,
  WorkshopComparison,
  WorkshopDiagnostics,
  WorkshopGallery,
  WorkshopLabState,
  WorkshopPin,
  WorkshopPinCase,
  WorkshopRenderOptions,
} from './types.ts';
import {
  WORKSHOP_CASE_VERSION,
  WORKSHOP_GALLERY_VERSION,
  WORKSHOP_PIN_VERSION,
  WORKSHOP_STATE_VERSION,
} from './types.ts';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));

function safeName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!cleaned) throw new Error(`Invalid name: "${name}"`);
  return cleaned;
}

/** Build a reopenable Micro Lab `#state=` link for a workshop case (22.8 rule 3). */
export async function workshopMicroLabLink(
  brief: RegionBrief,
  options: { role?: 'contestant' | 'gladiator'; caseId?: string; label?: string; camera?: WorkshopCamera } = {},
): Promise<string> {
  const state: WorkshopLabState = {
    tool: 'region-workshop',
    version: WORKSHOP_STATE_VERSION,
    brief,
    ...(options.role ? { role: options.role } : {}),
    ...(options.caseId ? { caseId: options.caseId } : {}),
    ...(options.label ? { label: options.label } : {}),
    ...(options.camera ? { camera: options.camera } : {}),
  };
  const fragment = await jsonFragment('state', state);
  return `${devOrigin().replace(/\/+$/, '')}/dev/micro${fragment}`;
}

function metricsFrom(built: BuiltRegion | undefined, diag: WorkshopDiagnostics | undefined): WorkshopCaseMetrics {
  if (!built || !diag) {
    return {
      elements: 0, lootTotal: 0, lootReachable: 0, lootUnreachable: 0, coreElements: 0,
      freeShare: 0, largestFreeArea: 0, routeCount: 0, maxDetourRatio: 0, meanDetourRatio: 0,
      totalRouteLength: 0, relinquishedCells: 0, delegatedChildren: 0,
    };
  }
  const largest = diag.fill.largest;
  return {
    elements: built.elements.length,
    lootTotal: diag.loot.total,
    lootReachable: diag.loot.reachable,
    lootUnreachable: diag.loot.unreachable,
    coreElements: built.coreElements.length,
    freeShare: diag.freeShare,
    largestFreeArea: largest ? largest.w * largest.h : 0,
    routeCount: diag.routes.count,
    maxDetourRatio: diag.routes.maxDetourRatio,
    meanDetourRatio: diag.routes.meanDetourRatio,
    totalRouteLength: diag.routes.totalRouteLength,
    relinquishedCells: diag.ownership.relinquishedCells,
    delegatedChildren: Object.keys(diag.ownership.delegatedChildren).length,
  };
}

function isFailureOutcome(status: DiagnosticOutcome): boolean {
  return status === 'confirmed_failure' || status === 'inconclusive' || status === 'error';
}

interface EffectiveCaseInputs {
  effectiveSeed: number;
  effectiveParams: Record<string, string | number | boolean>;
  effectiveBrief: RegionBrief;
  briefHash: string;
  contextHash: string;
  cacheKey: string;
}

/** Resolve effective brief, briefHash, and visual/neighbor contextHash once for build, inspect, pin, and export. */
function resolveEffectiveCase(
  caseObj: WorkshopCase,
  overrides: { seed?: number; parameters?: Record<string, string | number | boolean> } = {},
): EffectiveCaseInputs {
  const effectiveSeed = overrides.seed ?? caseObj.seed;
  const effectiveParams = { ...caseObj.parameters, ...(overrides.parameters ?? {}) };
  const effectiveBrief: RegionBrief = {
    ...caseObj.brief,
    seed: effectiveSeed,
    ...(Object.keys(effectiveParams).length ? { parameters: effectiveParams } : {}),
  };
  const briefHash = stableHash(effectiveBrief);
  const neighborDigest = (caseObj.neighbors ?? []).map((n) => ({
    id: n.brief.id,
    hash: stableHash(regionResultContent(n)),
  }));
  const contextHash = stableHash({ scale: caseObj.scale, neighbors: neighborDigest });
  return {
    effectiveSeed,
    effectiveParams,
    effectiveBrief,
    briefHash,
    contextHash,
    cacheKey: `${caseObj.id}|${briefHash}|${contextHash}`,
  };
}

function camerasEqual(a?: WorkshopCamera, b?: WorkshopCamera): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom && a.width === b.width && a.height === b.height;
}

/**
 * Shared render/camera resolution for `compare` and `replay` (#1977, review #1744).
 * Starts from the saved render options and saved resolved camera, overlaying only
 * explicitly supplied fields from `overrideRender`, so a zoom-only override preserves
 * center and viewport and an omitted override never falls back to the reviewer's session camera.
 */
function resolveComparisonRender(
  savedRender: WorkshopRenderOptions | undefined,
  savedCamera: Required<WorkshopCamera> | undefined,
  overrideRender: WorkshopRenderOptions | undefined,
): WorkshopRenderOptions {
  const baseRender: WorkshopRenderOptions = savedRender ?? { mode: 'none' };
  const merged: WorkshopRenderOptions = overrideRender
    ? { ...baseRender, ...overrideRender }
    : { ...baseRender };
  const baseCamera = savedCamera ?? savedRender?.camera;
  const overrideCamera = overrideRender?.camera;
  if (baseCamera || overrideCamera) {
    merged.camera = {
      ...(baseCamera ?? {}),
      ...(overrideCamera ?? {}),
    };
  }
  return merged;
}

function visualSettingsMismatch(
  beforeRender: WorkshopRenderOptions | undefined,
  beforeCamera: Required<WorkshopCamera> | undefined,
  afterRender: WorkshopRenderOptions,
  explicitCamera: WorkshopCamera | undefined,
): boolean {
  if (beforeRender && afterRender.mode !== 'none' && beforeRender.mode !== 'none') {
    if (beforeRender.mode !== afterRender.mode) return true;
    if ((beforeRender.roofs ?? true) !== (afterRender.roofs ?? true)) return true;
    if ((beforeRender.canopyFade ?? false) !== (afterRender.canopyFade ?? false)) return true;
    if ((beforeRender.lighting ?? true) !== (afterRender.lighting ?? true)) return true;
    if ((beforeRender.fog ?? false) !== (afterRender.fog ?? false)) return true;
    if ((beforeRender.theme ?? 'signature') !== (afterRender.theme ?? 'signature')) return true;
  }
  if (explicitCamera && beforeCamera) {
    if (explicitCamera.x !== undefined && explicitCamera.x !== beforeCamera.x) return true;
    if (explicitCamera.y !== undefined && explicitCamera.y !== beforeCamera.y) return true;
    if (explicitCamera.zoom !== undefined && explicitCamera.zoom !== beforeCamera.zoom) return true;
    if (explicitCamera.width !== undefined && explicitCamera.width !== beforeCamera.width) return true;
    if (explicitCamera.height !== undefined && explicitCamera.height !== beforeCamera.height) return true;
  } else if (explicitCamera && beforeRender?.camera && !camerasEqual(explicitCamera, beforeRender.camera)) {
    return true;
  }
  return false;
}

function computeRankScore(
  metric: CompareRankMetric,
  before: WorkshopCaseMetrics,
  after: WorkshopCaseMetrics,
  beforeTimings?: WorkshopCaseSummary['timings'],
  afterTimings?: WorkshopCaseSummary['timings'],
): number {
  if (metric === 'navigation' || metric === 'detour') {
    const detourDelta = Math.abs(after.maxDetourRatio - before.maxDetourRatio) * 100 +
      Math.abs(after.meanDetourRatio - before.meanDetourRatio) * 50;
    const lenDelta = Math.abs(after.totalRouteLength - before.totalRouteLength) / 100;
    const unreachDelta = Math.abs(after.lootUnreachable - before.lootUnreachable) * 25;
    return Number((detourDelta + lenDelta + unreachDelta).toFixed(4));
  }
  if (metric === 'fill') return Number((Math.abs(after.freeShare - before.freeShare) * 100).toFixed(4));
  if (metric === 'elements') return Math.abs(after.elements - before.elements);
  if (metric === 'loot') return Math.abs(after.lootTotal - before.lootTotal) + Math.abs(after.lootReachable - before.lootReachable);
  if (metric === 'buildMs' && beforeTimings && afterTimings) {
    return Number(Math.abs(afterTimings.buildMs - beforeTimings.buildMs).toFixed(2));
  }
  return 0;
}

export interface SessionStateFile {
  selectedCaseId?: string;
  activeGallery?: string;
  camera?: WorkshopCamera;
  role?: 'contestant' | 'gladiator';
}

function validateSelection(state: SessionStateFile): void {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('expected a selection object');
  for (const key of ['activeGallery', 'selectedCaseId'] as const) {
    if (state[key] !== undefined && typeof state[key] !== 'string') throw new Error(`expected a string for ${key}`);
  }
  if (state.role !== undefined && state.role !== 'contestant' && state.role !== 'gladiator')
    throw new Error('expected contestant or gladiator for role');
  const camera = state.camera;
  if (camera === undefined) return;
  if (!camera || typeof camera !== 'object' || Array.isArray(camera)) throw new Error('expected a camera object');
  for (const key of ['x', 'y', 'zoom', 'width', 'height'] as const) {
    if (camera[key] !== undefined && !Number.isFinite(camera[key])) throw new Error(`expected a finite number for camera.${key}`);
  }
}

export interface BuildSingleRequest {
  caseId?: string;
  gallery?: string;
  case?: WorkshopCase;
  type?: string;
  preset?: string;
  brief?: RegionBrief;
  seed?: number;
  parameters?: Record<string, string | number | boolean>;
  render?: WorkshopRenderOptions;
  role?: 'contestant' | 'gladiator';
  captureTrace?: boolean;
  /** When true, run synchronously in-process instead of the warm worker (e.g. fresh one-shot check). */
  oneShot?: boolean;
}

export interface PinRequest {
  name: string;
  gallery?: string;
  caseIds?: string[];
  render?: WorkshopRenderOptions;
}

export interface CompareRequest {
  pinName: string;
  gallery?: string;
  caseIds?: string[];
  rankBy?: CompareRankMetric;
  top?: number;
  render?: WorkshopRenderOptions;
  contactSheet?: boolean;
}

export interface ExportRequest {
  caseId: string;
  gallery?: string;
  outPath?: string;
  render?: WorkshopRenderOptions;
}

export interface ReplayRequest {
  bundlePath: string;
  render?: WorkshopRenderOptions;
  oneShot?: boolean;
}

export class WorkshopSession {
  readonly sessionId: string;
  readonly rootDir: string;
  readonly sessionDir: string;
  readonly galleriesDir: string;
  readonly pinsDir: string;
  readonly artifactsDir: string;
  readonly exportsDir: string;
  readonly worker: WarmBuilderWorker;
  readonly productionRenderer: WarmProductionRenderer;
  private readonly stateFile: string;
  private state: SessionStateFile;
  private lastBuiltCache = new Map<string, {
    caseObj: WorkshopCase;
    built?: BuiltRegion;
    diagnostics?: WorkshopDiagnostics;
    summary: WorkshopCaseSummary;
    traces?: BuildingTrace[];
  }>();

  constructor(options: { sessionId?: string; rootDir?: string; watchDirs?: readonly string[] } = {}) {
    this.sessionId = safeName(options.sessionId ?? 'default');
    this.rootDir = options.rootDir ?? REPO_ROOT;
    this.sessionDir = path.join(this.rootDir, 'test-results', 'region-workshop', this.sessionId);
    this.galleriesDir = path.join(this.sessionDir, 'galleries');
    this.pinsDir = path.join(this.sessionDir, 'pins');
    this.artifactsDir = path.join(this.sessionDir, 'artifacts');
    this.exportsDir = path.join(this.sessionDir, 'exports');
    fs.mkdirSync(this.galleriesDir, { recursive: true });
    fs.mkdirSync(this.pinsDir, { recursive: true });
    fs.mkdirSync(this.artifactsDir, { recursive: true });
    fs.mkdirSync(this.exportsDir, { recursive: true });
    this.stateFile = path.join(this.sessionDir, 'state.json');
    this.state = this.loadState();
    this.worker = new WarmBuilderWorker({ rootDir: this.rootDir, ...(options.watchDirs ? { watchDirs: options.watchDirs } : {}) });
    this.productionRenderer = new WarmProductionRenderer();
  }

  private loadState(): SessionStateFile {
    try {
      const state = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) as SessionStateFile;
      validateSelection(state);
      return state;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Cannot load Workshop selection ${this.stateFile}: ${reason}. Repair the file or move it aside to reset the selection.`, { cause: error });
    }
  }

  setSelection(update: Partial<SessionStateFile>): SessionStateFile {
    // Refuse to overwrite damaged preferences, but keep this session's selection
    // together even if another CLI or MCP session has saved its own since opening.
    this.loadState();
    const next = { ...this.state, ...update };
    validateSelection(next);
    const temporary = `${this.stateFile}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' });
      fs.renameSync(temporary, this.stateFile);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    this.state = next;
    return this.state;
  }

  getSelection(): SessionStateFile {
    return { ...this.state };
  }

  saveGallery(gallery: WorkshopGallery): string {
    const file = path.join(this.galleriesDir, `${safeName(gallery.name)}.json`);
    fs.writeFileSync(file, JSON.stringify(gallery, null, 2) + '\n');
    this.setSelection({ activeGallery: gallery.name });
    return file;
  }

  loadGallery(name: string): WorkshopGallery {
    const file = path.join(this.galleriesDir, `${safeName(name)}.json`);
    if (!fs.existsSync(file)) throw new Error(`Gallery "${name}" not found in session "${this.sessionId}"`);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as WorkshopGallery;
    if (parsed.version !== WORKSHOP_GALLERY_VERSION) {
      throw new Error(`Unsupported gallery version ${String((parsed as unknown as Record<string, unknown>).version)}; expected ${WORKSHOP_GALLERY_VERSION}`);
    }
    return parsed;
  }

  discover(req: DiscoverRequest): {
    coverage: ReturnType<typeof discoverCases>['coverage'];
    cases: Array<{
      id: string;
      label: string;
      type: string;
      seed: number;
      sourceKind: string;
      shapeStats: WorkshopCase['shapeStats'];
    }>;
    galleryPath?: string;
  } {
    const res = discoverCases(req);
    let galleryPath: string | undefined;
    if (res.gallery) {
      galleryPath = this.saveGallery(res.gallery);
    }
    return {
      coverage: res.coverage,
      cases: res.cases.map((c) => ({
        id: c.id,
        label: c.label,
        type: c.brief.type,
        seed: c.seed,
        sourceKind: c.provenance.sourceKind,
        shapeStats: c.shapeStats,
      })),
      ...(galleryPath ? { galleryPath } : {}),
    };
  }

  resolveCase(req: { caseId?: string; gallery?: string; case?: WorkshopCase; type?: string; preset?: string; brief?: RegionBrief; seed?: number; parameters?: Record<string, string | number | boolean> }): WorkshopCase {
    if (req.case) return req.case;
    if (req.brief) {
      const seed = req.seed ?? req.brief.seed;
      const parameters = { ...(req.brief.parameters ?? {}), ...(req.parameters ?? {}) };
      const brief: RegionBrief = { ...req.brief, seed, ...(Object.keys(parameters).length ? { parameters } : {}) };
      return {
        id: req.caseId ?? `brief-${brief.type}-${brief.id}-${seed}`,
        label: `${brief.type} · ${brief.id} (seed ${seed})`,
        brief,
        seed,
        parameters,
        scale: { cellSize: brief.cellSize, bodyProfile: 'cell' },
        provenance: {
          sourceKind: 'file',
          regionId: brief.id,
          gitCommit: currentGitCommit(),
          regionTypesVersion: REGION_TYPES_VERSION,
          capturedAt: new Date().toISOString(),
        },
        shapeStats: analyzeBriefShape(brief),
      };
    }
    if (req.type) {
      return syntheticPresetCase(req.preset ?? 'typical-lot', req.type, {
        seed: req.seed,
        parameters: req.parameters,
        gitCommit: currentGitCommit(),
      });
    }
    const galleryName = req.gallery ?? this.state.activeGallery;
    if (!galleryName) throw new Error('Specify caseId + gallery, case, brief, or type');
    const gallery = this.loadGallery(galleryName);
    const id = req.caseId ?? this.state.selectedCaseId ?? gallery.cases[0]?.id;
    const found = gallery.cases.find((c) => c.id === id);
    if (!found) throw new Error(`Case "${String(id)}" not found in gallery "${galleryName}"`);
    return found;
  }

  async buildCase(
    caseObj: WorkshopCase,
    options: {
      seed?: number;
      parameters?: Record<string, string | number | boolean>;
      render?: WorkshopRenderOptions;
      role?: 'contestant' | 'gladiator';
      captureTrace?: boolean;
      artifactPrefix?: string;
      oneShot?: boolean;
      /** When false (used by compare and replay), never fall back to or mutate session camera. */
      useSessionCamera?: boolean;
    } = {},
  ): Promise<{
    summary: WorkshopCaseSummary;
    built?: BuiltRegion;
    diagnostics?: WorkshopDiagnostics;
    traces?: BuildingTrace[];
    reloaded: boolean;
    pngBytes?: Uint8Array;
  }> {
    const t0 = performance.now();
    const resolved = resolveEffectiveCase(caseObj, { seed: options.seed, parameters: options.parameters });
    const { effectiveSeed, effectiveParams, effectiveBrief, contextHash, cacheKey } = resolved;
    const useSessionCamera = options.useSessionCamera !== false;
    const renderOpts: WorkshopRenderOptions = options.render ?? { mode: 'none' };
    if (useSessionCamera && renderOpts.camera) this.setSelection({ camera: renderOpts.camera });
    const camera = renderOpts.camera ?? (useSessionCamera ? this.state.camera : undefined);

    const workerReq = {
      brief: effectiveBrief,
      seed: effectiveSeed,
      parameters: effectiveParams,
      ...(caseObj.neighbors?.length ? { neighbors: caseObj.neighbors } : {}),
      render: renderOpts.mode === 'production' ? { mode: 'none' as const } : renderOpts,
      captureTrace: options.captureTrace === true,
    };

    const res = options.oneShot
      ? await this.worker.buildOneShot(workerReq)
      : await this.worker.build(workerReq);

    const artifacts: WorkshopCaseSummary['artifacts'] = {};
    let renderMs = res.renderMs;
    let pngBytes: Uint8Array | undefined;
    let resolvedCamera: Required<WorkshopCamera> | undefined;
    const prefix = safeName(options.artifactPrefix ?? caseObj.id);

    if (res.ok && res.built) {
      if (res.schematicPng) {
        const out = path.join(this.artifactsDir, `${prefix}-schematic.png`);
        fs.writeFileSync(out, res.schematicPng);
        artifacts.schematicPng = out;
        pngBytes = res.schematicPng;
      }
      if (res.diagnosticPng) {
        const out = path.join(this.artifactsDir, `${prefix}-diagnostic.png`);
        fs.writeFileSync(out, res.diagnosticPng);
        artifacts.diagnosticPng = out;
        pngBytes = res.diagnosticPng;
      }
      if (renderOpts.mode === 'production') {
        const prod = await this.productionRenderer.renderRegion(res.built, {
          neighbors: caseObj.neighbors,
          render: { ...renderOpts, camera },
          fingerprint: computeRendererFingerprint(this.rootDir),
        });
        const out = path.join(this.artifactsDir, `${prefix}-production.png`);
        fs.writeFileSync(out, prod.png);
        artifacts.productionPng = out;
        renderMs = prod.renderMs;
        resolvedCamera = prod.camera;
        pngBytes = prod.png;
      }
    }

    const status: DiagnosticOutcome = !res.ok ? 'error' : (res.diagnostics?.outcome ?? 'error');
    const valid = res.ok && (res.diagnostics?.valid ?? false);
    const links: WorkshopCaseSummary['links'] = {
      microLab: await workshopMicroLabLink(effectiveBrief, {
        role: options.role ?? this.state.role,
        caseId: caseObj.id,
        label: caseObj.label,
        camera: resolvedCamera ?? camera,
      }),
      ...(caseObj.mapState ? { mapLab: await labLink(caseObj.mapState) } : {}),
    };

    const summary: WorkshopCaseSummary = {
      caseId: caseObj.id,
      label: caseObj.label,
      type: effectiveBrief.type,
      seed: effectiveSeed,
      status,
      valid,
      briefHash: res.briefHash,
      contextHash,
      resultHash: res.resultHash,
      regionTypesVersion: res.regionTypesVersion,
      sourceFingerprint: res.sourceFingerprint,
      ...(resolvedCamera ? { resolvedCamera } : {}),
      ...(res.error ? { error: res.error } : {}),
      counts: {
        cells: caseObj.shapeStats.cells,
        portals: caseObj.shapeStats.portals,
        holes: caseObj.shapeStats.holes,
        elements: res.built?.elements.length ?? 0,
        loot: res.sites?.loot ?? {},
        coreElements: res.sites?.coreElements ?? {},
        ...(res.built?.manifest ? { manifest: res.built.manifest } : {}),
        delegatedChildren: res.diagnostics?.ownership.delegatedChildren ?? {},
      },
      timings: {
        buildMs: res.buildMs,
        checkMs: res.checkMs,
        renderMs,
        totalMs: Number((performance.now() - t0).toFixed(2)),
      },
      metrics: metricsFrom(res.built, res.diagnostics),
      diagnosticHighlights: {
        outcome: status,
        sampledValid: res.diagnostics?.sampled.valid ?? false,
        ...(res.diagnostics?.thorough ? { thoroughValid: res.diagnostics.thorough.valid } : {}),
        recoveredByThorough: status === 'recovered' && res.diagnostics?.thorough?.valid === true,
        cordWitnessRecovered: res.diagnostics?.cordWitnessRecovered ?? false,
        fillErrorCount: res.diagnostics?.fillErrors.length ?? 0,
        failedPortals: res.diagnostics?.entrances.failedPortals ?? [],
        attestationPresent: res.diagnostics?.attestation === 'verified',
      },
      artifacts,
      links,
    };

    this.lastBuiltCache.set(cacheKey, {
      caseObj,
      built: res.built,
      diagnostics: res.diagnostics,
      summary,
      traces: res.traces,
    });
    this.setSelection({ selectedCaseId: caseObj.id });

    return {
      summary,
      built: res.built,
      diagnostics: res.diagnostics,
      traces: res.traces,
      reloaded: res.reloaded,
      pngBytes,
    };
  }

  async build(req: BuildSingleRequest): Promise<{
    reloaded: boolean;
    summaries: WorkshopCaseSummary[];
    pngs: Uint8Array[];
  }> {
    if (req.gallery && !req.caseId && !req.case && !req.brief && !req.type) {
      const gallery = this.loadGallery(req.gallery);
      const summaries: WorkshopCaseSummary[] = [];
      const pngs: Uint8Array[] = [];
      let reloaded = false;
      for (const c of gallery.cases) {
        const r = await this.buildCase(c, {
          seed: req.seed,
          parameters: req.parameters,
          render: req.render,
          role: req.role,
          captureTrace: req.captureTrace,
          oneShot: req.oneShot,
        });
        reloaded = reloaded || r.reloaded;
        summaries.push(r.summary);
        if (r.pngBytes) pngs.push(r.pngBytes);
      }
      return { reloaded, summaries, pngs };
    }
    const c = this.resolveCase(req);
    const r = await this.buildCase(c, {
      seed: req.seed,
      parameters: req.parameters,
      render: req.render,
      role: req.role,
      captureTrace: req.captureTrace,
      oneShot: req.oneShot,
    });
    return { reloaded: r.reloaded, summaries: [r.summary], pngs: r.pngBytes ? [r.pngBytes] : [] };
  }

  async inspect(req: {
    caseId?: string;
    gallery?: string;
    case?: WorkshopCase;
    type?: string;
    preset?: string;
    brief?: RegionBrief;
    seed?: number;
    parameters?: Record<string, string | number | boolean>;
    target: InspectTarget;
    trace?: boolean;
  }): Promise<Record<string, unknown>> {
    const c = this.resolveCase(req);
    const { cacheKey } = resolveEffectiveCase(c, { seed: req.seed, parameters: req.parameters });
    const cached = this.lastBuiltCache.get(cacheKey);
    const needsRebuild = !cached || !cached.built || !cached.diagnostics || (req.trace && !cached.traces) ||
      cached.summary.sourceFingerprint !== this.worker.getFingerprint();
    const res = needsRebuild
      ? await this.buildCase(c, { seed: req.seed, parameters: req.parameters, captureTrace: req.trace === true })
      : { summary: cached.summary, built: cached.built, diagnostics: cached.diagnostics, traces: cached.traces };
    if (!res.built || !res.diagnostics) {
      return { caseId: c.id, status: res.summary.status, error: res.summary.error ?? 'Build failed' };
    }
    return {
      caseId: c.id,
      summary: res.summary,
      inspection: inspectBuiltCase(res.built, res.diagnostics, req.target, req.trace ? res.traces : undefined),
    };
  }

  async pin(req: PinRequest): Promise<{ pinPath: string; pin: WorkshopPin }> {
    const galleryName = req.gallery ?? this.state.activeGallery;
    if (!galleryName) throw new Error('pin requires gallery (or an active gallery in this session)');
    const gallery = this.loadGallery(galleryName);
    const selected = req.caseIds?.length
      ? gallery.cases.filter((c) => req.caseIds!.includes(c.id))
      : gallery.cases;
    if (!selected.length) throw new Error('No cases matched for pin');

    const pinDir = path.join(this.pinsDir, safeName(req.name));
    fs.mkdirSync(pinDir, { recursive: true });
    const render = req.render ?? { mode: 'schematic' };
    const cases: Record<string, WorkshopPinCase> = {};
    let fp = this.worker.getFingerprint();
    let version = REGION_TYPES_VERSION;

    for (const c of selected) {
      const built = await this.buildCase(c, {
        render,
        artifactPrefix: `pin-${safeName(req.name)}-${c.id}`,
      });
      fp = built.summary.sourceFingerprint;
      version = built.summary.regionTypesVersion;
      const pinArtifacts: WorkshopCaseSummary['artifacts'] = {};
      if (built.pngBytes) {
        const extName = `${safeName(c.id)}-${render.mode}.png`;
        const dest = path.join(pinDir, extName);
        fs.writeFileSync(dest, built.pngBytes);
        if (render.mode === 'schematic') pinArtifacts.schematicPng = dest;
        else if (render.mode === 'diagnostic') pinArtifacts.diagnosticPng = dest;
        else if (render.mode === 'production') pinArtifacts.productionPng = dest;
      }
      cases[c.id] = {
        caseId: c.id,
        briefHash: built.summary.briefHash,
        contextHash: built.summary.contextHash,
        resultHash: built.summary.resultHash,
        status: built.summary.status,
        valid: built.summary.valid,
        metrics: built.summary.metrics,
        timings: built.summary.timings,
        diagnosticHighlights: built.summary.diagnosticHighlights,
        artifacts: pinArtifacts,
        routes: built.diagnostics?.routes.items ?? [],
        renderOptions: {
          ...render,
          ...(built.summary.resolvedCamera ? { camera: built.summary.resolvedCamera } : render.camera ? { camera: render.camera } : this.state.camera ? { camera: this.state.camera } : {}),
        },
        ...(built.summary.resolvedCamera ? { resolvedCamera: built.summary.resolvedCamera } : {}),
      };
    }

    const pin: WorkshopPin = {
      version: WORKSHOP_PIN_VERSION,
      name: req.name,
      galleryName,
      createdAt: new Date().toISOString(),
      gitCommit: currentGitCommit(),
      regionTypesVersion: version,
      sourceFingerprint: fp,
      renderOptions: render,
      cases,
    };
    const pinPath = path.join(pinDir, 'pin.json');
    fs.writeFileSync(pinPath, JSON.stringify(pin, null, 2) + '\n');
    return { pinPath, pin };
  }

  loadPin(name: string): WorkshopPin {
    const pinPath = path.join(this.pinsDir, safeName(name), 'pin.json');
    if (!fs.existsSync(pinPath)) throw new Error(`Pin "${name}" not found in session "${this.sessionId}"`);
    const parsed = JSON.parse(fs.readFileSync(pinPath, 'utf8')) as WorkshopPin;
    if (parsed.version !== WORKSHOP_PIN_VERSION) {
      throw new Error(`Unsupported pin version ${String((parsed as unknown as Record<string, unknown>).version)}; expected ${WORKSHOP_PIN_VERSION}`);
    }
    return parsed;
  }

  async compare(req: CompareRequest): Promise<{ comparison: WorkshopComparison; images: Uint8Array[] }> {
    const pin = this.loadPin(req.pinName);
    const galleryName = req.gallery ?? pin.galleryName;
    const gallery = this.loadGallery(galleryName);
    const rankMetric: CompareRankMetric = req.rankBy ?? 'navigation';
    const top = req.top ?? 5;
    // Match the pin's render/camera settings unless explicitly overridden.
    const render: WorkshopRenderOptions = req.render ?? pin.renderOptions ?? { mode: 'schematic' };

    const selected = req.caseIds?.length
      ? gallery.cases.filter((c) => req.caseIds!.includes(c.id))
      : gallery.cases;

    const currentIds = new Set(selected.map((c) => c.id));
    const pinIds = new Set(Object.keys(pin.cases));
    const missingInCurrent = [...pinIds].filter((id) => !currentIds.has(id));
    const missingInPin = [...currentIds].filter((id) => !pinIds.has(id));
    const staleCases: string[] = [];
    const contextDriftCases: string[] = [];
    const cameraMismatchCases: string[] = [];

    const diffs: WorkshopCaseDiff[] = [];
    const builtAfterPngs = new Map<string, Uint8Array>();
    let currentFp = this.worker.getFingerprint();
    let currentVersion = REGION_TYPES_VERSION;

    for (const c of selected) {
      const before = pin.cases[c.id];
      if (!before) continue;
      // Build without rendering first so we only pay production render cost for changed/failed cases!
      const afterBuild = await this.buildCase(c, { render: { mode: 'none' } });
      currentFp = afterBuild.summary.sourceFingerprint;
      currentVersion = afterBuild.summary.regionTypesVersion;
      const staleBrief = before.briefHash !== afterBuild.summary.briefHash;
      if (staleBrief) staleCases.push(c.id);
      const contextDrift = Boolean(before.contextHash && before.contextHash !== afterBuild.summary.contextHash);
      if (contextDrift) contextDriftCases.push(c.id);
      const caseRender = resolveComparisonRender(before.renderOptions ?? pin.renderOptions, before.resolvedCamera, req.render);
      const cameraMismatch = visualSettingsMismatch(before.renderOptions, before.resolvedCamera, caseRender, req.render?.camera);
      if (cameraMismatch) cameraMismatchCases.push(c.id);

      const changedMetrics: Record<string, { before: number; after: number; delta: number }> = {};
      const metricKeys = Object.keys(before.metrics) as Array<keyof WorkshopCaseMetrics>;
      for (const k of metricKeys) {
        const bv = before.metrics[k];
        const av = afterBuild.summary.metrics[k];
        if (bv !== av) {
          changedMetrics[k] = { before: bv, after: av, delta: Number((av - bv).toFixed(4)) };
        }
      }
      const timingDelta = Number((afterBuild.summary.timings.buildMs - before.timings.buildMs).toFixed(2));
      if (rankMetric === 'buildMs' && timingDelta !== 0) {
        changedMetrics.buildMs = { before: before.timings.buildMs, after: afterBuild.summary.timings.buildMs, delta: timingDelta };
      }
      const resultHashChanged = before.resultHash !== afterBuild.summary.resultHash;
      const isNewFailure = !isFailureOutcome(before.status) && isFailureOutcome(afterBuild.summary.status);
      const isFixedFailure = isFailureOutcome(before.status) && !isFailureOutcome(afterBuild.summary.status);
      const changed = resultHashChanged || contextDrift || before.status !== afterBuild.summary.status || Object.keys(changedMetrics).length > 0;
      const rankScore = computeRankScore(rankMetric, before.metrics, afterBuild.summary.metrics, before.timings, afterBuild.summary.timings) +
        (isNewFailure ? 1000 : 0) + (resultHashChanged ? 0.0001 : 0);

      diffs.push({
        caseId: c.id,
        label: c.label,
        type: c.brief.type,
        seed: c.seed,
        changed,
        resultHashChanged,
        staleBrief,
        contextDrift,
        cameraMismatch,
        beforeStatus: before.status,
        afterStatus: afterBuild.summary.status,
        isNewFailure,
        isFixedFailure,
        rankScore,
        rankMetric,
        changedMetrics,
        beforeSummary: before,
        afterSummary: afterBuild.summary,
        artifacts: {
          ...(before.artifacts.productionPng ?? before.artifacts.diagnosticPng ?? before.artifacts.schematicPng
            ? { beforePng: before.artifacts.productionPng ?? before.artifacts.diagnosticPng ?? before.artifacts.schematicPng }
            : {}),
        },
      });
    }

    const newFailures = diffs.filter((d) => d.isNewFailure).sort((a, b) => b.rankScore - a.rankScore);
    const fixedFailures = diffs.filter((d) => d.isFixedFailure).sort((a, b) => b.rankScore - a.rankScore);
    const topChanges = diffs
      .filter((d) => d.changed)
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, top);

    // Render after-images and before/after contact sheets for new failures + top changes.
    const toVisualize = new Map<string, WorkshopCaseDiff>();
    for (const d of [...newFailures, ...topChanges]) toVisualize.set(d.caseId, d);
    const images: Uint8Array[] = [];
    const sheetTiles: ContactSheetTile[] = [];

    if (render.mode !== 'none' && toVisualize.size > 0) {
      for (const [id, diff] of toVisualize) {
        const c = selected.find((x) => x.id === id)!;
        // Start from the pinned case's saved render & resolved camera; overlay only explicit fields.
        const caseRender = resolveComparisonRender(
          diff.beforeSummary.renderOptions ?? pin.renderOptions,
          diff.beforeSummary.resolvedCamera,
          req.render,
        );
        const rendered = await this.buildCase(c, {
          render: caseRender,
          useSessionCamera: false,
          artifactPrefix: `cmp-${safeName(req.pinName)}-${id}-after`,
        });
        const afterPngPath = rendered.summary.artifacts.productionPng ??
          rendered.summary.artifacts.diagnosticPng ??
          rendered.summary.artifacts.schematicPng;
        if (afterPngPath) diff.artifacts.afterPng = afterPngPath;
        if (rendered.pngBytes) builtAfterPngs.set(id, rendered.pngBytes);

        const beforePath = diff.artifacts.beforePng;
        if (beforePath && fs.existsSync(beforePath) && rendered.pngBytes) {
          const beforeBytes = new Uint8Array(fs.readFileSync(beforePath));
          const pairSheet = composeContactSheet([
            { label: `BEFORE ${id} (${diff.beforeStatus})`, png: beforeBytes },
            { label: `AFTER ${id} (${diff.afterStatus})`, png: rendered.pngBytes },
          ], { columns: 2 });
          const pairPath = path.join(this.artifactsDir, `cmp-${safeName(req.pinName)}-${safeName(id)}-pair.png`);
          fs.writeFileSync(pairPath, pairSheet);
          diff.artifacts.contactSheetPng = pairPath;
          sheetTiles.push(
            { label: `BEFORE ${id}`, png: beforeBytes },
            { label: `AFTER ${id}`, png: rendered.pngBytes },
          );
        } else if (rendered.pngBytes) {
          sheetTiles.push({ label: `AFTER ${id}`, png: rendered.pngBytes });
        }
      }
    }

    let contactSheetPng: string | undefined;
    if (req.contactSheet !== false && sheetTiles.length > 0) {
      const sheet = composeContactSheet(sheetTiles, { columns: 2 });
      contactSheetPng = path.join(this.artifactsDir, `cmp-${safeName(req.pinName)}-sheet.png`);
      fs.writeFileSync(contactSheetPng, sheet);
      images.push(sheet);
    } else if (builtAfterPngs.size > 0) {
      for (const png of [...builtAfterPngs.values()].slice(0, 4)) images.push(png);
    }

    const changedCount = diffs.filter((d) => d.changed).length;
    const comparison: WorkshopComparison = {
      pinName: req.pinName,
      comparedAt: new Date().toISOString(),
      pinSourceFingerprint: pin.sourceFingerprint,
      currentSourceFingerprint: currentFp,
      pinRegionTypesVersion: pin.regionTypesVersion,
      currentRegionTypesVersion: currentVersion,
      codeChanged: pin.sourceFingerprint !== currentFp || pin.regionTypesVersion !== currentVersion,
      unchanged: changedCount === 0 && staleCases.length === 0 && contextDriftCases.length === 0 && cameraMismatchCases.length === 0 && missingInCurrent.length === 0 && missingInPin.length === 0,
      staleCases,
      contextDriftCases,
      cameraMismatchCases,
      missingInCurrent,
      missingInPin,
      totalCompared: diffs.length,
      changedCount,
      newFailures,
      fixedFailures,
      topChanges,
      ...(contactSheetPng ? { contactSheetPng } : {}),
      rankMetric,
    };

    return { comparison, images };
  }

  async exportCase(req: ExportRequest): Promise<{ bundlePath: string; bundle: WorkshopCaseBundle }> {
    const c = this.resolveCase({ caseId: req.caseId, gallery: req.gallery });
    const built = await this.buildCase(c, { render: req.render ?? { mode: 'none' } });
    const bundle: WorkshopCaseBundle = {
      version: WORKSHOP_CASE_VERSION,
      exportedAt: new Date().toISOString(),
      case: c,
      ...(req.render
        ? {
          renderOptions: {
            ...req.render,
            ...(built.summary.resolvedCamera ? { camera: built.summary.resolvedCamera } : req.render.camera ? { camera: req.render.camera } : this.state.camera ? { camera: this.state.camera } : {}),
          },
        }
        : {}),
      expected: {
        briefHash: built.summary.briefHash,
        contextHash: built.summary.contextHash,
        resultHash: built.summary.resultHash,
        status: built.summary.status,
        valid: built.summary.valid,
        metrics: built.summary.metrics,
        regionTypesVersion: built.summary.regionTypesVersion,
        sourceFingerprint: built.summary.sourceFingerprint,
        ...(built.summary.resolvedCamera ? { resolvedCamera: built.summary.resolvedCamera } : {}),
      },
      links: built.summary.links,
    };
    const bundlePath = req.outPath
      ? path.resolve(req.outPath)
      : path.join(this.exportsDir, `${safeName(c.id)}.workshop-case.json`);
    fs.mkdirSync(path.dirname(bundlePath), { recursive: true });
    fs.writeFileSync(bundlePath, JSON.stringify(bundle, null, 2) + '\n');
    return { bundlePath, bundle };
  }

  async replayCase(req: ReplayRequest): Promise<{
    bundlePath: string;
    provenance: WorkshopCase['provenance'];
    matchesExpected: boolean;
    briefMatches: boolean;
    contextMatches: boolean;
    framingMatches: boolean;
    resultMatches: boolean;
    versionMatches: boolean;
    staleWarning?: string;
    summary: WorkshopCaseSummary;
    expected?: WorkshopCaseBundle['expected'];
    pngBytes?: Uint8Array;
  }> {
    const abs = path.resolve(req.bundlePath);
    const parsed = JSON.parse(fs.readFileSync(abs, 'utf8')) as WorkshopCaseBundle;
    if (parsed.version !== WORKSHOP_CASE_VERSION) {
      throw new Error(`Unsupported case bundle version ${String((parsed as unknown as Record<string, unknown>).version)}; expected ${WORKSHOP_CASE_VERSION}`);
    }
    const exp = parsed.expected;
    const replayRender = resolveComparisonRender(parsed.renderOptions, exp?.resolvedCamera, req.render);
    const built = await this.buildCase(parsed.case, {
      render: replayRender,
      useSessionCamera: false,
      oneShot: req.oneShot === true,
      artifactPrefix: `replay-${safeName(parsed.case.id)}`,
    });
    const briefMatches = !exp || exp.briefHash === built.summary.briefHash;
    const contextMatches = !exp?.contextHash || exp.contextHash === built.summary.contextHash;
    const framingMismatch = visualSettingsMismatch(parsed.renderOptions, exp?.resolvedCamera, replayRender, req.render?.camera) ||
      Boolean(exp?.resolvedCamera && built.summary.resolvedCamera && !camerasEqual(exp.resolvedCamera, built.summary.resolvedCamera));
    const framingMatches = !framingMismatch;
    const resultMatches = !exp || exp.resultHash === built.summary.resultHash;
    const versionMatches = !exp || exp.regionTypesVersion === built.summary.regionTypesVersion;
    const matchesExpected = briefMatches && contextMatches && framingMatches && resultMatches && versionMatches;
    const staleReasons: string[] = [];
    if (!briefMatches) staleReasons.push('brief hash differs from exported bundle');
    if (!contextMatches) staleReasons.push(`visual/neighbor context hash differs (${exp?.contextHash} -> ${built.summary.contextHash})`);
    if (!framingMatches) staleReasons.push('camera/visual framing differs from exported bundle');
    if (!versionMatches) staleReasons.push(`regionTypesVersion changed (${exp?.regionTypesVersion} -> ${built.summary.regionTypesVersion})`);
    if (!resultMatches) staleReasons.push(`rebuilt result hash differs (${exp?.resultHash} -> ${built.summary.resultHash})`);

    return {
      bundlePath: abs,
      provenance: parsed.case.provenance,
      matchesExpected,
      briefMatches,
      contextMatches,
      framingMatches,
      resultMatches,
      versionMatches,
      ...(staleReasons.length ? { staleWarning: staleReasons.join('; ') } : {}),
      summary: built.summary,
      ...(exp ? { expected: exp } : {}),
      ...(built.pngBytes ? { pngBytes: built.pngBytes } : {}),
    };
  }

  status(): Record<string, unknown> {
    const galleries = fs.existsSync(this.galleriesDir)
      ? fs.readdirSync(this.galleriesDir).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''))
      : [];
    const pins = fs.existsSync(this.pinsDir)
      ? fs.readdirSync(this.pinsDir).filter((d) => fs.existsSync(path.join(this.pinsDir, d, 'pin.json')))
      : [];
    return {
      sessionId: this.sessionId,
      sessionDir: this.sessionDir,
      workerRunning: this.worker.isRunning(),
      workerReloads: this.worker.reloads,
      workerLastColdStartMs: this.worker.lastColdStartMs,
      workerLoadedFingerprint: this.worker.getLoadedFingerprint(),
      currentSourceFingerprint: this.worker.getFingerprint(),
      productionRendererRunning: this.productionRenderer.isRunning(),
      regionTypesVersion: REGION_TYPES_VERSION,
      selection: this.state,
      galleries,
      pins,
    };
  }

  async close(): Promise<void> {
    await this.worker.close();
    await this.productionRenderer.close();
  }
}

export { stableHash };
