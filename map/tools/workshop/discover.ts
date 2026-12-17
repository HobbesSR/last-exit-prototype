import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { REGION_TYPES, REGION_TYPES_VERSION } from '../../micro/region-types.ts';
import { compileAuthoredReference, AUTHORED_REFERENCE_VERSION } from '../../micro/authored-reference.ts';
import type { AuthoredRegionReference } from '../../micro/authored-reference.ts';
import type { BuiltRegion, RegionBrief } from '../../micro/types.ts';
import { bundledLibrary, chainParams, generate, readMap } from '../core.ts';
import { experimentLibrary, mapExperiments, stateOf } from '../lab-state.ts';
import type { MapExperiments } from '../lab-state.ts';
import { SYNTHETIC_PRESETS, analyzeBriefShape, syntheticPresetCase } from './presets.ts';
import type {
  DiscoveryCoverage,
  WorkshopCase,
  WorkshopFilter,
  WorkshopGallery,
  WorkshopCaseBundle,
} from './types.ts';
import { WORKSHOP_CASE_VERSION, WORKSHOP_GALLERY_VERSION } from './types.ts';

export type DiscoverSource =
  | { kind: 'synthetic'; types?: string[]; presets?: string[]; seeds?: number[]; parameters?: Record<string, string | number | boolean> }
  | { kind: 'map'; seeds: Array<string | number>; params?: Record<string, unknown>; experiments?: MapExperiments; includeNeighbors?: boolean }
  | { kind: 'cache'; dir?: string; types?: string[]; maxMaps?: number }
  | { kind: 'file'; path: string };

export interface DiscoverRequest {
  sources: DiscoverSource[];
  filter?: WorkshopFilter;
  limit?: number;
  representative?: boolean;
  galleryName?: string;
}

export interface DiscoverResult {
  coverage: DiscoveryCoverage;
  cases: WorkshopCase[];
  gallery?: WorkshopGallery;
}

export function currentGitCommit(): string | undefined {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function sizeBucket(cells: number): 'tiny' | 'small' | 'medium' | 'large' {
  if (cells <= 100) return 'tiny';
  if (cells <= 280) return 'small';
  if (cells <= 520) return 'medium';
  return 'large';
}

export function matchesFilter(c: WorkshopCase, filter?: WorkshopFilter): boolean {
  if (!filter) return true;
  if (filter.type !== undefined) {
    const allowed = Array.isArray(filter.type) ? filter.type : [filter.type];
    if (!allowed.includes(c.brief.type)) return false;
  }
  const s = c.shapeStats;
  if (filter.minCells !== undefined && s.cells < filter.minCells) return false;
  if (filter.maxCells !== undefined && s.cells > filter.maxCells) return false;
  if (filter.minWidth !== undefined && s.width < filter.minWidth) return false;
  if (filter.maxWidth !== undefined && s.width > filter.maxWidth) return false;
  if (filter.minHeight !== undefined && s.height < filter.minHeight) return false;
  if (filter.maxHeight !== undefined && s.height > filter.maxHeight) return false;
  if (filter.irregular !== undefined && s.isIrregular !== filter.irregular) return false;
  if (filter.hasHoles !== undefined && s.hasHoles !== filter.hasHoles) return false;
  if (filter.minHoles !== undefined && s.holes < filter.minHoles) return false;
  if (filter.maxHoles !== undefined && s.holes > filter.maxHoles) return false;
  if (filter.minPortals !== undefined && s.portals < filter.minPortals) return false;
  if (filter.maxPortals !== undefined && s.portals > filter.maxPortals) return false;
  if (filter.parameters) {
    const bp = { ...(c.brief.parameters ?? {}), ...c.parameters };
    for (const [k, v] of Object.entries(filter.parameters)) {
      if (bp[k] !== v) return false;
    }
  }
  return true;
}

function computeCoverage(totalScanned: number, matched: readonly WorkshopCase[], selected: readonly WorkshopCase[]): DiscoveryCoverage {
  const byType: Record<string, number> = {};
  const bySource: Record<string, number> = {};
  const byPortals: Record<string, number> = {};
  const byShape = { rectangle: 0, irregular: 0 };
  const byHoles = { withHoles: 0, withoutHoles: 0 };
  const bySizeBucket = { tiny: 0, small: 0, medium: 0, large: 0 };

  for (const c of matched) {
    byType[c.brief.type] = (byType[c.brief.type] ?? 0) + 1;
    bySource[c.provenance.sourceKind] = (bySource[c.provenance.sourceKind] ?? 0) + 1;
    const pk = String(c.shapeStats.portals);
    byPortals[pk] = (byPortals[pk] ?? 0) + 1;
    if (c.shapeStats.isIrregular) byShape.irregular++; else byShape.rectangle++;
    if (c.shapeStats.hasHoles) byHoles.withHoles++; else byHoles.withoutHoles++;
    bySizeBucket[sizeBucket(c.shapeStats.cells)]++;
  }
  return {
    totalScanned,
    matched: matched.length,
    selected: selected.length,
    byType,
    bySource,
    byShape,
    byHoles,
    byPortals,
    bySizeBucket,
  };
}

/**
 * Select a representative subset diversifying across source, shape class, size bucket,
 * hole presence, and portal count.
 */
function pickRepresentative(cases: readonly WorkshopCase[], limit: number): WorkshopCase[] {
  if (cases.length <= limit) return [...cases];
  const buckets = new Map<string, WorkshopCase[]>();
  for (const c of cases) {
    const key = [
      c.provenance.sourceKind,
      c.brief.type,
      c.shapeStats.isIrregular ? 'irreg' : 'rect',
      c.shapeStats.hasHoles ? 'hole' : 'solid',
      sizeBucket(c.shapeStats.cells),
      Math.min(4, c.shapeStats.portals),
    ].join('|');
    const list = buckets.get(key) ?? [];
    list.push(c);
    buckets.set(key, list);
  }
  const picked: WorkshopCase[] = [];
  const keys = [...buckets.keys()].sort();
  let round = 0;
  while (picked.length < limit) {
    let added = false;
    for (const k of keys) {
      const list = buckets.get(k)!;
      if (round < list.length) {
        picked.push(list[round]!);
        added = true;
        if (picked.length >= limit) break;
      }
    }
    if (!added) break;
    round++;
  }
  return picked;
}

function adjacentNeighbors(target: BuiltRegion, all: readonly BuiltRegion[]): BuiltRegion[] {
  const targetBox = analyzeBriefShape(target.brief).bbox;
  const pad = Math.max(4, Math.ceil(Math.max(targetBox.maxX - targetBox.minX + 1, targetBox.maxY - targetBox.minY + 1) / 2));
  return all.filter((r) => {
    if (r.brief.id === target.brief.id) return false;
    const b = analyzeBriefShape(r.brief).bbox;
    return b.maxX >= targetBox.minX - pad && b.minX <= targetBox.maxX + pad &&
      b.maxY >= targetBox.minY - pad && b.minY <= targetBox.maxY + pad;
  });
}

function loadCasesFromFile(filePath: string, gitCommit?: string): WorkshopCase[] {
  const abs = path.resolve(filePath);
  const rawBuf = fs.readFileSync(abs);
  const text = abs.endsWith('.gz') ? zlib.gunzipSync(rawBuf).toString('utf8') : rawBuf.toString('utf8');
  const parsed = JSON.parse(text) as Record<string, unknown>;
  const now = new Date().toISOString();

  // 1. Exported workshop case bundle
  if (parsed.version === WORKSHOP_CASE_VERSION && parsed.case) {
    return [(parsed as unknown as WorkshopCaseBundle).case];
  }
  // 2. Saved workshop gallery
  if (parsed.version === WORKSHOP_GALLERY_VERSION && Array.isArray(parsed.cases)) {
    return (parsed as unknown as WorkshopGallery).cases;
  }
  // 3. Authored region reference (authored-region-2)
  if (parsed.version === AUTHORED_REFERENCE_VERSION) {
    const compiled = compileAuthoredReference(parsed as unknown as AuthoredRegionReference);
    const brief = compiled.result.brief;
    const base = path.basename(abs, path.extname(abs));
    return [{
      id: `file-${base}-${brief.id}`,
      label: `${brief.type} · ${base} (${brief.id})`,
      brief,
      seed: brief.seed,
      parameters: { ...(brief.parameters ?? {}) },
      scale: { cellSize: brief.cellSize, bodyProfile: 'cell' },
      provenance: { sourceKind: 'file', filePath: abs, ...(gitCommit ? { gitCommit } : {}), regionTypesVersion: REGION_TYPES_VERSION, capturedAt: now },
      shapeStats: analyzeBriefShape(brief),
    }];
  }
  // 4. Chain map JSON (has layout + results or layoutOnly)
  if (parsed.layout && typeof parsed.layout === 'object') {
    const map = readMap(parsed);
    const base = path.basename(abs, path.extname(abs));
    return map.results.map((r) => ({
      id: `file-${base}-${r.brief.id}`,
      label: `${r.brief.type} · ${base} · ${r.brief.id}`,
      brief: r.brief,
      seed: r.brief.seed,
      parameters: { ...(r.brief.parameters ?? {}) },
      scale: { cellSize: r.brief.cellSize, bodyProfile: 'cell' },
      provenance: {
        sourceKind: 'file',
        filePath: abs,
        regionId: r.brief.id,
        mapSeed: String(map.layout.seed),
        ...(gitCommit ? { gitCommit } : {}),
        regionTypesVersion: REGION_TYPES_VERSION,
        capturedAt: now,
      },
      shapeStats: analyzeBriefShape(r.brief),
      neighbors: adjacentNeighbors(r, map.results),
    }));
  }
  // 5. region-2 built result (has brief + elements)
  if (parsed.brief && typeof parsed.brief === 'object' && Array.isArray(parsed.elements)) {
    const brief = parsed.brief as RegionBrief;
    const base = path.basename(abs, path.extname(abs));
    return [{
      id: `file-${base}-${brief.id}`,
      label: `${brief.type} · ${base} (${brief.id})`,
      brief,
      seed: brief.seed,
      parameters: { ...(brief.parameters ?? {}) },
      scale: { cellSize: brief.cellSize, bodyProfile: 'cell' },
      provenance: { sourceKind: 'file', filePath: abs, regionId: brief.id, ...(gitCommit ? { gitCommit } : {}), regionTypesVersion: REGION_TYPES_VERSION, capturedAt: now },
      shapeStats: analyzeBriefShape(brief),
    }];
  }
  // 6. Array of briefs or brief records
  if (Array.isArray(parsed)) {
    const base = path.basename(abs, path.extname(abs));
    const cases: WorkshopCase[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const entry = parsed[i] as Record<string, unknown>;
      const brief = (entry.brief ?? entry) as RegionBrief;
      if (!brief || !Array.isArray(brief.cells) || !Array.isArray(brief.portals)) continue;
      cases.push({
        id: `file-${base}-${brief.id ?? i}-${brief.seed}`,
        label: `${brief.type} · ${base} #${i} (${brief.id ?? i})`,
        brief,
        seed: brief.seed,
        parameters: { ...(brief.parameters ?? {}) },
        scale: { cellSize: brief.cellSize, bodyProfile: 'cell' },
        provenance: { sourceKind: 'file', filePath: abs, regionId: brief.id, ...(gitCommit ? { gitCommit } : {}), regionTypesVersion: REGION_TYPES_VERSION, capturedAt: now },
        shapeStats: analyzeBriefShape(brief),
      });
    }
    return cases;
  }
  // 7. Raw RegionBrief
  if (Array.isArray(parsed.cells) && Array.isArray(parsed.portals) && typeof parsed.type === 'string') {
    const brief = parsed as unknown as RegionBrief;
    const base = path.basename(abs, path.extname(abs));
    return [{
      id: `file-${base}-${brief.id}`,
      label: `${brief.type} · ${base} (${brief.id})`,
      brief,
      seed: brief.seed,
      parameters: { ...(brief.parameters ?? {}) },
      scale: { cellSize: brief.cellSize, bodyProfile: 'cell' },
      provenance: { sourceKind: 'file', filePath: abs, regionId: brief.id, ...(gitCommit ? { gitCommit } : {}), regionTypesVersion: REGION_TYPES_VERSION, capturedAt: now },
      shapeStats: analyzeBriefShape(brief),
    }];
  }
  throw new Error(`Unrecognized case file format: ${filePath}`);
}

function loadCasesFromCache(dir: string, types?: string[], maxMaps = 50, gitCommit?: string): WorkshopCase[] {
  const regionsDir = path.join(path.resolve(dir), 'regions');
  if (!fs.existsSync(regionsDir)) return [];
  const typeDirs = (types && types.length ? types : fs.readdirSync(regionsDir))
    .filter((t) => fs.existsSync(path.join(regionsDir, t)));
  const cases: WorkshopCase[] = [];
  const now = new Date().toISOString();

  for (const type of typeDirs) {
    const tdir = path.join(regionsDir, type);
    const files = fs.readdirSync(tdir).filter((f) => f.endsWith('.json.gz')).sort().slice(0, maxMaps);
    for (const file of files) {
      const mapKey = file.replace(/\.json\.gz$/, '');
      const records = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(tdir, file))).toString('utf8')) as Array<{ brief: RegionBrief }>;
      for (const rec of records) {
        const brief = rec.brief;
        cases.push({
          id: `cache-${mapKey}-${brief.id}`,
          label: `${brief.type} · ${mapKey} · ${brief.id}`,
          brief,
          seed: brief.seed,
          parameters: { ...(brief.parameters ?? {}) },
          scale: { cellSize: brief.cellSize, bodyProfile: 'cell' },
          provenance: {
            sourceKind: 'cache',
            cacheDir: path.resolve(dir),
            cacheMapKey: mapKey,
            regionId: brief.id,
            ...(gitCommit ? { gitCommit } : {}),
            regionTypesVersion: REGION_TYPES_VERSION,
            capturedAt: now,
          },
          shapeStats: analyzeBriefShape(brief),
        });
      }
    }
  }
  return cases;
}

/** Discover workshop cases from synthetic presets, map generation, cached briefs, or saved files. */
export function discoverCases(request: DiscoverRequest): DiscoverResult {
  const gitCommit = currentGitCommit();
  const scanned: WorkshopCase[] = [];
  const seenIds = new Set<string>();
  const pushUnique = (c: WorkshopCase) => {
    if (seenIds.has(c.id)) return;
    seenIds.add(c.id);
    scanned.push(c);
  };

  for (const src of request.sources) {
    if (src.kind === 'synthetic') {
      const types = src.types?.length
        ? src.types
        : request.filter?.type
          ? (Array.isArray(request.filter.type) ? request.filter.type : [request.filter.type])
          : Object.keys(REGION_TYPES);
      const presets = src.presets?.length ? src.presets : SYNTHETIC_PRESETS.map((p) => p.id);
      const seeds = src.seeds?.length ? src.seeds : [4217];
      for (const type of types) {
        for (const preset of presets) {
          for (const seed of seeds) {
            pushUnique(syntheticPresetCase(preset, type, { seed, parameters: src.parameters, gitCommit }));
          }
        }
      }
    } else if (src.kind === 'map') {
      const params = chainParams(src.params ?? {});
      const experiments = mapExperiments(src.experiments ?? {});
      const lib = experimentLibrary(bundledLibrary(params), experiments);
      const now = new Date().toISOString();
      for (const seed of src.seeds) {
        const map = generate(seed, params, lib);
        for (const res of map.results) {
          const brief = res.brief;
          const mapState = stateOf(map.layout.seed, params, experiments, { region: brief.id });
          pushUnique({
            id: `map-${String(map.layout.seed)}-${brief.id}`,
            label: `${brief.type} · map ${map.layout.seed} · ${brief.id}`,
            brief,
            seed: brief.seed,
            parameters: { ...(brief.parameters ?? {}) },
            pilotSettings: experiments,
            scale: { cellSize: brief.cellSize, bodyProfile: 'cell' },
            provenance: {
              sourceKind: 'map',
              mapSeed: String(map.layout.seed),
              mapParams: params as unknown as Record<string, unknown>,
              experiments,
              regionId: brief.id,
              ...(gitCommit ? { gitCommit } : {}),
              regionTypesVersion: REGION_TYPES_VERSION,
              capturedAt: now,
            },
            shapeStats: analyzeBriefShape(brief),
            ...(src.includeNeighbors !== false ? { neighbors: adjacentNeighbors(res, map.results) } : {}),
            mapState,
          });
        }
      }
    } else if (src.kind === 'cache') {
      const dir = src.dir ?? path.resolve('test-results/sweep-briefs');
      const types = src.types ?? (request.filter?.type
        ? (Array.isArray(request.filter.type) ? request.filter.type : [request.filter.type])
        : undefined);
      for (const c of loadCasesFromCache(dir, types, src.maxMaps, gitCommit)) pushUnique(c);
    } else if (src.kind === 'file') {
      for (const c of loadCasesFromFile(src.path, gitCommit)) pushUnique(c);
    }
  }

  const matched = scanned.filter((c) => matchesFilter(c, request.filter));
  const limit = request.limit ?? matched.length;
  const selected = request.representative === false
    ? matched.slice(0, limit)
    : pickRepresentative(matched, limit);
  const coverage = computeCoverage(scanned.length, matched, selected);

  const gallery: WorkshopGallery | undefined = request.galleryName
    ? {
      version: WORKSHOP_GALLERY_VERSION,
      name: request.galleryName,
      createdAt: new Date().toISOString(),
      ...(request.filter ? { filter: request.filter } : {}),
      coverage,
      cases: selected,
    }
    : undefined;

  return { coverage, cases: selected, ...(gallery ? { gallery } : {}) };
}
