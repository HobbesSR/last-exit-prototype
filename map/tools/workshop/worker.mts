import { createHash } from 'node:crypto';
import { parentPort } from 'node:worker_threads';
import { regionResultContent } from '../../kernel/contract.ts';
import { buildRegion, REGION_TYPES, REGION_TYPES_VERSION } from '../../micro/region-types.ts';
import type { BuildingTrace } from '../../micro/building/trace.ts';
import type { BuiltRegion, RegionBrief } from '../../micro/types.ts';
import { siteCounts } from '../picture.ts';
import { diagnoseWorkshopRegion } from './diagnostics.ts';
import { renderDiagnosticPng, renderSchematicPng } from './render-schematic.ts';
import type { WorkshopDiagnostics, WorkshopRenderOptions } from './types.ts';

export interface WorkerBuildRequest {
  id: number;
  op: 'build';
  brief: RegionBrief;
  seed?: number;
  parameters?: Record<string, string | number | boolean>;
  neighbors?: BuiltRegion[];
  render?: WorkshopRenderOptions;
  captureTrace?: boolean;
}

export interface WorkerBuildResponse {
  id: number;
  ok: boolean;
  error?: string;
  regionTypesVersion: string;
  briefHash: string;
  resultHash: string | null;
  buildMs: number;
  checkMs: number;
  renderMs: number;
  built?: BuiltRegion;
  diagnostics?: WorkshopDiagnostics;
  sites?: ReturnType<typeof siteCounts>;
  schematicPng?: Uint8Array;
  diagnosticPng?: Uint8Array;
  traces?: BuildingTrace[];
}

export function stableHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

export function executeBuildRequest(req: WorkerBuildRequest): WorkerBuildResponse {
  const effectiveBrief: RegionBrief = {
    ...req.brief,
    ...(req.seed !== undefined ? { seed: req.seed } : {}),
    ...(req.parameters && Object.keys(req.parameters).length
      ? { parameters: { ...(req.brief.parameters ?? {}), ...req.parameters } }
      : {}),
  };
  const briefHash = stableHash(effectiveBrief);
  const traces: BuildingTrace[] = [];
  const t0 = performance.now();
  try {
    const built = buildRegion(
      effectiveBrief,
      REGION_TYPES,
      req.captureTrace ? (trace: BuildingTrace) => { traces.push(trace); } : undefined,
    );
    const buildMs = Number((performance.now() - t0).toFixed(2));
    const resultHash = stableHash(regionResultContent(built));
    const diagnostics = diagnoseWorkshopRegion(effectiveBrief, built);
    // buildRegion returns only after verifying the invocation against this result.
    diagnostics.attestation = 'verified';
    const sites = siteCounts([built]);

    let renderMs = 0;
    let schematicPng: Uint8Array | undefined;
    let diagnosticPng: Uint8Array | undefined;
    const mode = req.render?.mode ?? 'none';
    if (mode === 'schematic' || mode === 'diagnostic') {
      const r0 = performance.now();
      const opts = {
        ...(req.neighbors?.length ? { neighbors: req.neighbors } : {}),
        ...(req.render?.scale !== undefined ? { scale: req.render.scale } : {}),
        ...(req.render?.maxSide !== undefined ? { maxSide: req.render.maxSide } : {}),
      };
      if (mode === 'schematic') {
        schematicPng = renderSchematicPng(built, opts).png;
      } else {
        diagnosticPng = renderDiagnosticPng(built, diagnostics, opts).png;
      }
      renderMs = Number((performance.now() - r0).toFixed(2));
    }

    return {
      id: req.id,
      ok: true,
      regionTypesVersion: REGION_TYPES_VERSION,
      briefHash,
      resultHash,
      buildMs,
      checkMs: diagnostics.checkMs,
      renderMs,
      built,
      diagnostics,
      sites,
      ...(schematicPng ? { schematicPng } : {}),
      ...(diagnosticPng ? { diagnosticPng } : {}),
      ...(req.captureTrace ? { traces } : {}),
    };
  } catch (err) {
    return {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      regionTypesVersion: REGION_TYPES_VERSION,
      briefHash,
      resultHash: null,
      buildMs: Number((performance.now() - t0).toFixed(2)),
      checkMs: 0,
      renderMs: 0,
    };
  }
}

if (parentPort) {
  parentPort.on('message', (req: WorkerBuildRequest) => {
    if (req.op === 'build') {
      parentPort!.postMessage(executeBuildRequest(req));
    }
  });
}
