import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { WorkerBuildRequest, WorkerBuildResponse } from './worker.mts';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const WORKER_URL = new URL('./worker.mts', import.meta.url);

const DEFAULT_BUILDER_DIRS = ['map/micro', 'map/kernel', 'shared'];
const DEFAULT_RENDERER_DIRS = ['public', 'shared', 'map/micro'];

function walkDirStats(dir: string, root: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDirStats(full, root, out);
    } else if (entry.isFile() && /\.(ts|mts|js|mjs|json)$/.test(entry.name)) {
      const st = fs.statSync(full);
      out.push(`${path.relative(root, full)}:${st.size}:${Math.trunc(st.mtimeMs)}`);
    }
  }
}

/** Fast content/mtime fingerprint of builder source directories so edits invalidate the warm worker. */
export function computeSourceFingerprint(dirs: readonly string[] = DEFAULT_BUILDER_DIRS, root = REPO_ROOT): string {
  const lines: string[] = [];
  for (const rel of dirs) {
    walkDirStats(path.resolve(root, rel), root, lines);
  }
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
}

export function computeRendererFingerprint(root = REPO_ROOT): string {
  return computeSourceFingerprint(DEFAULT_RENDERER_DIRS, root);
}

/**
 * Manages a warm Node worker_threads isolate for region builds and diagnostics.
 * Automatically recycles the worker when any builder source file changes on disk,
 * guaranteeing edits are reloaded without silently reusing stale module cache.
 */
export class WarmBuilderWorker {
  private worker: Worker | null = null;
  private workerFingerprint: string | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (res: WorkerBuildResponse) => void; reject: (err: Error) => void }>();
  private watchDirs: readonly string[];
  private rootDir: string;
  public reloads = 0;
  public lastColdStartMs = 0;

  constructor(options: { watchDirs?: readonly string[]; rootDir?: string } = {}) {
    this.watchDirs = options.watchDirs ?? DEFAULT_BUILDER_DIRS;
    this.rootDir = options.rootDir ?? REPO_ROOT;
  }

  getFingerprint(): string {
    return computeSourceFingerprint(this.watchDirs, this.rootDir);
  }

  isRunning(): boolean {
    return this.worker !== null;
  }

  getLoadedFingerprint(): string | null {
    return this.workerFingerprint;
  }

  private async ensureWorker(): Promise<{ fingerprint: string; reloaded: boolean }> {
    const fp = this.getFingerprint();
    if (this.worker && this.workerFingerprint === fp) {
      return { fingerprint: fp, reloaded: false };
    }
    const t0 = performance.now();
    await this.close();
    const w = new Worker(WORKER_URL);
    w.on('message', (msg: WorkerBuildResponse) => {
      const slot = this.pending.get(msg.id);
      if (slot) {
        this.pending.delete(msg.id);
        slot.resolve(msg);
      }
    });
    w.on('error', (err) => {
      for (const slot of this.pending.values()) slot.reject(err);
      this.pending.clear();
      if (this.worker === w) {
        this.worker = null;
        this.workerFingerprint = null;
      }
    });
    w.on('exit', (code) => {
      if (code !== 0) {
        const err = new Error(`Workshop worker exited with code ${code}`);
        for (const slot of this.pending.values()) slot.reject(err);
        this.pending.clear();
      }
      if (this.worker === w) {
        this.worker = null;
        this.workerFingerprint = null;
      }
    });
    this.worker = w;
    this.workerFingerprint = fp;
    this.reloads++;
    this.lastColdStartMs = Number((performance.now() - t0).toFixed(2));
    return { fingerprint: fp, reloaded: true };
  }

  async build(req: Omit<WorkerBuildRequest, 'id' | 'op'>): Promise<WorkerBuildResponse & { sourceFingerprint: string; reloaded: boolean }> {
    const { fingerprint, reloaded } = await this.ensureWorker();
    const id = this.nextId++;
    const full: WorkerBuildRequest = { ...req, id, op: 'build' };
    const res = await new Promise<WorkerBuildResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage(full);
    });
    return { ...res, sourceFingerprint: fingerprint, reloaded };
  }

  /**
   * Run a single build in a brand-new ephemeral worker isolate so one-shot parity
   * and replay always execute fresh on-disk modules rather than the host's ESM cache.
   */
  async buildOneShot(req: Omit<WorkerBuildRequest, 'id' | 'op'>): Promise<WorkerBuildResponse & { sourceFingerprint: string; reloaded: boolean }> {
    const fingerprint = this.getFingerprint();
    const w = new Worker(WORKER_URL);
    try {
      const res = await new Promise<WorkerBuildResponse>((resolve, reject) => {
        w.once('message', (msg: WorkerBuildResponse) => resolve(msg));
        w.once('error', reject);
        w.once('exit', (code) => {
          if (code !== 0) reject(new Error(`One-shot workshop worker exited with code ${code}`));
        });
        w.postMessage({ ...req, id: 1, op: 'build' } satisfies WorkerBuildRequest);
      });
      return { ...res, sourceFingerprint: fingerprint, reloaded: true };
    } finally {
      await w.terminate().catch(() => {});
    }
  }

  async close(): Promise<void> {
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      this.workerFingerprint = null;
      for (const slot of this.pending.values()) slot.reject(new Error('Workshop worker closed'));
      this.pending.clear();
      await w.terminate().catch(() => {});
    }
  }
}
