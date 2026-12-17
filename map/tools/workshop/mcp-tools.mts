import { assertObject } from '../core.ts';
import type { InspectTarget } from './diagnostics.ts';
import type { DiscoverRequest } from './discover.ts';
import { SYNTHETIC_PRESETS } from './presets.ts';
import { WorkshopSession } from './session.mts';
import type { CompareRankMetric, WorkshopRenderOptions } from './types.ts';

type Args = Record<string, unknown>;

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpImagesResult {
  images: Uint8Array[];
  value: unknown;
}

const renderSchema = {
  type: 'object',
  description: 'Optional picture rendering: mode is none (default), schematic, diagnostic (overlays routes, recovered paths, fill gaps, unreachable loot), or production (headless Chrome production arena renderer at gameplay zoom).',
  properties: {
    mode: { enum: ['none', 'schematic', 'diagnostic', 'production'] },
    camera: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        zoom: { type: 'number' },
        width: { type: 'integer' },
        height: { type: 'integer' },
      },
    },
    roofs: { type: 'boolean' },
    canopyFade: { type: 'boolean' },
    lighting: { type: 'boolean' },
    fog: { type: 'boolean' },
    theme: { type: 'string' },
    scale: { type: 'integer', minimum: 1, maximum: 24 },
    maxSide: { type: 'integer', minimum: 128, maximum: 2400 },
  },
};

const sessionIdProp = {
  type: 'string',
  description: 'Isolated workshop session ID (stored under test-results/region-workshop/<sessionId>/). Defaults to "default".',
};

export const WORKSHOP_TOOLS: McpToolDef[] = [
  {
    name: 'workshop_discover',
    description: `Discover region cases from synthetic presets (${SYNTHETIC_PRESETS.map((p) => p.id).join(', ')}), one-time map generation (with optional regionPilots), cached sweep briefs, or saved files. Filter by type, size, irregularity, holes, portals, and parameters. Records coverage and can save a representative gallery.`,
    inputSchema: {
      type: 'object',
      required: ['sources'],
      properties: {
        sessionId: sessionIdProp,
        sources: {
          type: 'array',
          items: {
            type: 'object',
            required: ['kind'],
            properties: {
              kind: { enum: ['synthetic', 'map', 'cache', 'file'] },
              types: { type: 'array', items: { type: 'string' } },
              presets: { type: 'array', items: { type: 'string' } },
              seeds: { type: 'array', items: { type: ['string', 'number'] } },
              parameters: { type: 'object' },
              params: { type: 'object' },
              experiments: { type: 'object' },
              includeNeighbors: { type: 'boolean' },
              dir: { type: 'string' },
              maxMaps: { type: 'integer', minimum: 1, maximum: 200 },
              path: { type: 'string' },
            },
          },
        },
        filter: {
          type: 'object',
          properties: {
            type: { type: ['string', 'array'] },
            minCells: { type: 'integer' },
            maxCells: { type: 'integer' },
            minWidth: { type: 'integer' },
            maxWidth: { type: 'integer' },
            minHeight: { type: 'integer' },
            maxHeight: { type: 'integer' },
            irregular: { type: 'boolean' },
            hasHoles: { type: 'boolean' },
            minHoles: { type: 'integer' },
            maxHoles: { type: 'integer' },
            minPortals: { type: 'integer' },
            maxPortals: { type: 'integer' },
            parameters: { type: 'object' },
          },
        },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        representative: { type: 'boolean', description: 'Diversify selection across shape, size, holes, and portals (default true).' },
        galleryName: { type: 'string', description: 'Save matched/selected cases as a named gallery in this session.' },
      },
    },
  },
  {
    name: 'workshop_build',
    description: 'Rebuild one captured case, a synthetic preset, a raw brief, or a saved gallery in the warm worker (auto-reloads on builder code edits). Returns compact structured summaries, diagnostics (sampled + thorough recovery, fill, route detour ratios, loot reach, separate attestation), timings, artifact paths, reopenable Micro Lab / Map Lab links, and optional inline pictures.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: sessionIdProp,
        caseId: { type: 'string' },
        gallery: { type: 'string' },
        type: { type: 'string' },
        preset: { enum: SYNTHETIC_PRESETS.map((p) => p.id) },
        brief: { type: 'object' },
        seed: { type: 'integer' },
        parameters: { type: 'object' },
        render: renderSchema,
        role: { enum: ['contestant', 'gladiator'], description: 'Initial walker body size for the Micro Lab handoff link.' },
        inlineImages: { type: 'boolean', description: 'Include up to 4 rendered PNGs inline in the MCP response (default true when render.mode != none).' },
        oneShot: { type: 'boolean', description: 'Run synchronously outside the warm worker for parity verification.' },
      },
    },
  },
  {
    name: 'workshop_inspect',
    description: 'Targeted inspection of one error, route, placement, or delegated child on a case, with opt-in detailed building traces.',
    inputSchema: {
      type: 'object',
      required: ['target'],
      properties: {
        sessionId: sessionIdProp,
        caseId: { type: 'string' },
        gallery: { type: 'string' },
        type: { type: 'string' },
        preset: { enum: SYNTHETIC_PRESETS.map((p) => p.id) },
        brief: { type: 'object' },
        seed: { type: 'integer' },
        parameters: { type: 'object' },
        target: {
          type: 'object',
          required: ['kind'],
          properties: {
            kind: { enum: ['error', 'route', 'placement', 'child'] },
            index: { type: 'integer', minimum: 0 },
            id: { type: 'string' },
            from: { type: 'string' },
            to: { type: 'string' },
          },
        },
        trace: { type: 'boolean', description: 'Opt-in detailed building design/allocation traces (default false).' },
      },
    },
  },
  {
    name: 'workshop_pin',
    description: 'Pin current build results, hashes, diagnostics, routes, and optional rendered before-pictures for a gallery so later edits can be compared on identical inputs and cameras.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        sessionId: sessionIdProp,
        name: { type: 'string' },
        gallery: { type: 'string' },
        caseIds: { type: 'array', items: { type: 'string' } },
        render: renderSchema,
      },
    },
  },
  {
    name: 'workshop_compare',
    description: 'Rebuild a gallery (reloading any edited code) and compare against a pinned build on identical inputs, cameras, and visual settings. Flags stale briefs or code changes, lists new/fixed failures, ranks top N changes by an explicit metric (navigation, detour, fill, elements, loot, buildMs), and renders before/after contact sheets.',
    inputSchema: {
      type: 'object',
      required: ['pinName'],
      properties: {
        sessionId: sessionIdProp,
        pinName: { type: 'string' },
        gallery: { type: 'string' },
        caseIds: { type: 'array', items: { type: 'string' } },
        rankBy: { enum: ['navigation', 'detour', 'fill', 'elements', 'loot', 'buildMs'] },
        top: { type: 'integer', minimum: 1, maximum: 20, description: 'Number of top changed cases to report and visualize (default 5).' },
        render: renderSchema,
        contactSheet: { type: 'boolean', description: 'Generate a side-by-side before/after contact sheet PNG (default true).' },
        inlineImages: { type: 'boolean', description: 'Return the contact sheet PNG inline (default true).' },
      },
    },
  },
  {
    name: 'workshop_export',
    description: 'Export a portable region-workshop-case-1 JSON bundle (brief, provenance, neighbor context, expected hashes/metrics, and reopenable links) under test-results/ so a reviewer in another worktree can replay it independently.',
    inputSchema: {
      type: 'object',
      required: ['caseId'],
      properties: {
        sessionId: sessionIdProp,
        caseId: { type: 'string' },
        gallery: { type: 'string' },
        outPath: { type: 'string' },
        render: renderSchema,
      },
    },
  },
  {
    name: 'workshop_replay',
    description: 'Independently replay an exported region-workshop-case-1 JSON bundle without the author session, verifying provenance and comparing rebuilt output against exported hashes/metrics.',
    inputSchema: {
      type: 'object',
      required: ['bundlePath'],
      properties: {
        sessionId: sessionIdProp,
        bundlePath: { type: 'string' },
        render: renderSchema,
        oneShot: { type: 'boolean' },
        inlineImages: { type: 'boolean' },
      },
    },
  },
  {
    name: 'workshop_status',
    description: 'Report warm worker/renderer state, loaded vs current source fingerprint, saved galleries, pins, and active selection/camera.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: sessionIdProp,
      },
    },
  },
  {
    name: 'workshop_close',
    description: 'Cleanly shut down the warm worker and optional headless production renderer for a workshop session.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: sessionIdProp,
      },
    },
  },
];

export class WorkshopToolRegistry {
  private sessions = new Map<string, WorkshopSession>();

  private getSession(args: Args): WorkshopSession {
    const id = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId.trim() : 'default';
    let s = this.sessions.get(id);
    if (!s) {
      s = new WorkshopSession({ sessionId: id });
      this.sessions.set(id, s);
    }
    return s;
  }

  has(name: string): boolean {
    return WORKSHOP_TOOLS.some((t) => t.name === name);
  }

  async invoke(name: string, a: Args): Promise<unknown> {
    if (name === 'workshop_discover') {
      const s = this.getSession(a);
      return s.discover(a as unknown as DiscoverRequest);
    }
    if (name === 'workshop_build') {
      const s = this.getSession(a);
      const render = a.render ? (assertObject(a.render, 'render') as unknown as WorkshopRenderOptions) : undefined;
      const res = await s.build({
        ...(typeof a.caseId === 'string' ? { caseId: a.caseId } : {}),
        ...(typeof a.gallery === 'string' ? { gallery: a.gallery } : {}),
        ...(typeof a.type === 'string' ? { type: a.type } : {}),
        ...(typeof a.preset === 'string' ? { preset: a.preset } : {}),
        ...(a.brief ? { brief: assertObject(a.brief, 'brief') as never } : {}),
        ...(a.seed !== undefined ? { seed: Number(a.seed) } : {}),
        ...(a.parameters ? { parameters: assertObject(a.parameters, 'parameters') as Record<string, string | number | boolean> } : {}),
        ...(render ? { render } : {}),
        ...(a.role === 'contestant' || a.role === 'gladiator' ? { role: a.role } : {}),
        ...(a.oneShot === true ? { oneShot: true } : {}),
      });
      const inline = a.inlineImages !== false && res.pngs.length > 0;
      const value = { reloaded: res.reloaded, count: res.summaries.length, summaries: res.summaries };
      return inline ? { images: res.pngs.slice(0, 4), value } satisfies McpImagesResult : value;
    }
    if (name === 'workshop_inspect') {
      const s = this.getSession(a);
      const target = assertObject(a.target, 'target') as unknown as InspectTarget;
      return s.inspect({
        ...(typeof a.caseId === 'string' ? { caseId: a.caseId } : {}),
        ...(typeof a.gallery === 'string' ? { gallery: a.gallery } : {}),
        ...(typeof a.type === 'string' ? { type: a.type } : {}),
        ...(typeof a.preset === 'string' ? { preset: a.preset } : {}),
        ...(a.brief ? { brief: assertObject(a.brief, 'brief') as never } : {}),
        ...(a.seed !== undefined ? { seed: Number(a.seed) } : {}),
        ...(a.parameters ? { parameters: assertObject(a.parameters, 'parameters') as Record<string, string | number | boolean> } : {}),
        target,
        trace: a.trace === true,
      });
    }
    if (name === 'workshop_pin') {
      const s = this.getSession(a);
      if (typeof a.name !== 'string' || !a.name.trim()) throw new Error('name is required');
      const render = a.render ? (assertObject(a.render, 'render') as unknown as WorkshopRenderOptions) : undefined;
      const { pinPath, pin } = await s.pin({
        name: a.name,
        ...(typeof a.gallery === 'string' ? { gallery: a.gallery } : {}),
        ...(Array.isArray(a.caseIds) ? { caseIds: a.caseIds.map(String) } : {}),
        ...(render ? { render } : {}),
      });
      return {
        pinPath,
        name: pin.name,
        galleryName: pin.galleryName,
        caseCount: Object.keys(pin.cases).length,
        sourceFingerprint: pin.sourceFingerprint,
        regionTypesVersion: pin.regionTypesVersion,
        createdAt: pin.createdAt,
      };
    }
    if (name === 'workshop_compare') {
      const s = this.getSession(a);
      if (typeof a.pinName !== 'string' || !a.pinName.trim()) throw new Error('pinName is required');
      const render = a.render ? (assertObject(a.render, 'render') as unknown as WorkshopRenderOptions) : undefined;
      const { comparison, images } = await s.compare({
        pinName: a.pinName,
        ...(typeof a.gallery === 'string' ? { gallery: a.gallery } : {}),
        ...(Array.isArray(a.caseIds) ? { caseIds: a.caseIds.map(String) } : {}),
        ...(typeof a.rankBy === 'string' ? { rankBy: a.rankBy as CompareRankMetric } : {}),
        ...(a.top !== undefined ? { top: Number(a.top) } : {}),
        ...(render ? { render } : {}),
        ...(a.contactSheet !== undefined ? { contactSheet: a.contactSheet === true } : {}),
      });
      const inline = a.inlineImages !== false && images.length > 0;
      return inline ? { images: images.slice(0, 4), value: comparison } satisfies McpImagesResult : comparison;
    }
    if (name === 'workshop_export') {
      const s = this.getSession(a);
      if (typeof a.caseId !== 'string' || !a.caseId.trim()) throw new Error('caseId is required');
      const render = a.render ? (assertObject(a.render, 'render') as unknown as WorkshopRenderOptions) : undefined;
      const { bundlePath, bundle } = await s.exportCase({
        caseId: a.caseId,
        ...(typeof a.gallery === 'string' ? { gallery: a.gallery } : {}),
        ...(typeof a.outPath === 'string' ? { outPath: a.outPath } : {}),
        ...(render ? { render } : {}),
      });
      return {
        bundlePath,
        caseId: bundle.case.id,
        version: bundle.version,
        provenance: bundle.case.provenance,
        expected: bundle.expected,
        links: bundle.links,
      };
    }
    if (name === 'workshop_replay') {
      const s = this.getSession(a);
      if (typeof a.bundlePath !== 'string' || !a.bundlePath.trim()) throw new Error('bundlePath is required');
      const render = a.render ? (assertObject(a.render, 'render') as unknown as WorkshopRenderOptions) : undefined;
      const { pngBytes, ...rest } = await s.replayCase({
        bundlePath: a.bundlePath,
        ...(render ? { render } : {}),
        oneShot: a.oneShot === true,
      });
      const inline = a.inlineImages !== false && pngBytes !== undefined;
      return inline ? { images: [pngBytes], value: rest } satisfies McpImagesResult : rest;
    }
    if (name === 'workshop_status') {
      return this.getSession(a).status();
    }
    if (name === 'workshop_close') {
      const id = typeof a.sessionId === 'string' && a.sessionId.trim() ? a.sessionId.trim() : 'default';
      const s = this.sessions.get(id);
      if (s) {
        await s.close();
        this.sessions.delete(id);
      }
      return { closed: true, sessionId: id };
    }
    throw new Error(`Unknown workshop tool: ${name}`);
  }

  async closeAll(): Promise<void> {
    for (const s of this.sessions.values()) {
      await s.close().catch(() => {});
    }
    this.sessions.clear();
  }
}
