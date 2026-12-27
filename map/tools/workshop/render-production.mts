import { createGenerationContext } from '../../../shared/map/context.ts';
import { containerBody } from '../../../shared/simulation/containers.ts';
import { playerZoom } from '../../../shared/view.ts';
import { builtMapFrame, builtPlayableArea, stampBuiltMap } from '../../micro/adapter.ts';
import type { BuiltRegion } from '../../micro/types.ts';
import type { WorkshopCamera, WorkshopRenderOptions } from './types.ts';

const DEFAULT_VIEWPORT = { width: 1280, height: 792 };

interface BrowserPageLike {
  route(url: string, handler: (route: { fulfill(opts: { contentType: string; body: string }): Promise<void> | void }) => unknown): Promise<void>;
  goto(url: string): Promise<unknown>;
  evaluate<T>(fn: (arg: T) => Promise<void> | void, arg: T): Promise<void>;
  screenshot(opts: { type: 'png' }): Promise<Buffer>;
  close(): Promise<void>;
}

interface BrowserSessionLike {
  base: string;
  browser: {
    newPage(opts: { viewport: { width: number; height: number }; deviceScaleFactor: number }): Promise<BrowserPageLike>;
  };
  close(): Promise<void>;
}

interface BrowserHelperModule {
  serveWithBrowser(options: Record<string, unknown>): Promise<BrowserSessionLike>;
  collectBrowserErrors(page: BrowserPageLike, errors: string[], options?: { consoleErrors?: boolean }): void;
}

/** Convert a single BuiltRegion (+ optional neighbors) into a GameMap for the production arena renderer. */
export function buildProductionGameMap(built: BuiltRegion, neighbors: readonly BuiltRegion[] = []) {
  const regions = [built, ...neighbors];
  const cellSize = built.brief.cellSize;
  const builtMap = { cellSize, regions, pairs: [] };
  const frame = builtMapFrame(builtMap);
  const pad = cellSize * 4;
  const origin = { x: frame.origin.x + pad, y: frame.origin.y + pad };
  const context = createGenerationContext(built.brief.seed);
  context.map.width = frame.width + pad * 2;
  context.map.height = frame.height + pad * 2;
  stampBuiltMap(context, builtMap, origin);
  const playableArea = builtPlayableArea(builtMap, origin);

  const containers: Array<{ id: string; kind: string; x: number; y: number; turn?: number }> = [];
  for (const reg of regions) {
    reg.loot.forEach((site, idx) => {
      if ('kind' in site && typeof site.kind === 'string') {
        containers.push({
          id: `${reg.brief.id}-c-${idx}`,
          kind: site.kind,
          x: origin.x + site.x,
          y: origin.y + site.y,
          ...('turn' in site && typeof site.turn === 'number' ? { turn: site.turn } : {}),
        });
      }
    });
  }

  // Chargers are core element sites, which stamping leaves to the live adapter.
  const chargers = regions.flatMap(reg => reg.coreElements.filter(site => site.kind === 'charger' || site.kind === 'extra-charger')
    .map((site, idx) => ({ id: `${reg.brief.id}-charger-${idx}`, x: origin.x + site.x, y: origin.y + site.y, nodeId: reg.brief.id })));

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of built.brief.cells) {
    const wx = c.x * cellSize + origin.x;
    const wy = c.y * cellSize + origin.y;
    if (wx < minX) minX = wx;
    if (wy < minY) minY = wy;
    if (wx + cellSize > maxX) maxX = wx + cellSize;
    if (wy + cellSize > maxY) maxY = wy + cellSize;
  }
  const center = {
    x: Number(((minX + maxX) / 2).toFixed(1)),
    y: Number(((minY + maxY) / 2).toFixed(1)),
  };
  return {
    gameMap: {
      ...context.map,
      playableArea,
      appearance: context.map.appearance ?? {},
      containers,
      chargers,
      items: [],
      physicsProps: [],
    },
    center,
    bounds: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY },
    frame: { ...frame, origin },
  };
}

/**
 * Warm headless Chromium + production arena renderer (`public/arena-scene.js`).
 * Keeps one local server + Chrome instance alive across calls, reloading the page
 * whenever renderer source files change.
 */
export class WarmProductionRenderer {
  private helper: BrowserHelperModule | null = null;
  private session: BrowserSessionLike | null = null;
  private page: BrowserPageLike | null = null;
  private lastFingerprint: string | null = null;
  private viewport = { ...DEFAULT_VIEWPORT };

  async ensureStarted(fingerprint: string, viewport = DEFAULT_VIEWPORT): Promise<void> {
    if (!this.helper) {
      const helperPath = '../../../tests/helpers/browser.js';
      this.helper = (await import(helperPath)) as BrowserHelperModule;
    }
    if (!this.session) {
      this.session = await this.helper.serveWithBrowser({ profileSummary: false, edge: false, devTools: 'all' });
    }
    const sizeChanged = viewport.width !== this.viewport.width || viewport.height !== this.viewport.height;
    if (!this.page || sizeChanged) {
      if (this.page) await this.page.close().catch(() => {});
      this.viewport = { ...viewport };
      this.page = await this.session.browser.newPage({ viewport: this.viewport, deviceScaleFactor: 1 });
      await this.page.route('**/workshop-render', (route) => route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><link rel="icon" href="data:,"><body style="margin:0;overflow:hidden;background:#0f172a">
          <script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script>
          <script src="/vendor/sat/SAT.js"></script>
          <script src="/vendor/phaser/phaser.min.js"></script>
        </body>`,
      }));
      this.lastFingerprint = null;
    }
    if (this.lastFingerprint !== fingerprint) {
      await this.page.goto(`${this.session.base}/workshop-render`);
      this.lastFingerprint = fingerprint;
    }
  }

  async renderRegion(
    built: BuiltRegion,
    options: {
      neighbors?: readonly BuiltRegion[];
      render: WorkshopRenderOptions;
      fingerprint: string;
    },
  ): Promise<{ png: Uint8Array; camera: Required<WorkshopCamera>; renderMs: number }> {
    const start = performance.now();
    const camIn = options.render.camera ?? {};
    const viewport = {
      width: camIn.width ?? DEFAULT_VIEWPORT.width,
      height: camIn.height ?? DEFAULT_VIEWPORT.height,
    };
    await this.ensureStarted(options.fingerprint, viewport);
    const page = this.page!;
    const errors: string[] = [];
    this.helper!.collectBrowserErrors(page, errors, { consoleErrors: true });

    const { gameMap, center } = buildProductionGameMap(built, options.neighbors ?? []);
    const zoom = camIn.zoom ?? playerZoom(viewport.width, viewport.height);
    const camera: Required<WorkshopCamera> = {
      x: camIn.x ?? center.x,
      y: camIn.y ?? center.y,
      zoom: Number(zoom.toFixed(4)),
      width: viewport.width,
      height: viewport.height,
    };
    const bodies = gameMap.containers.map((c) => ({
      ...containerBody(c as unknown as Parameters<typeof containerBody>[0]),
      owner: { kind: 'container', variant: c.kind, opened: false },
    }));
    const theme = options.render.theme ?? 'signature';
    const roofs = options.render.roofs !== false;
    const canopyFade = options.render.canopyFade === true;
    const fog = options.render.fog === true;

    interface EvalPayload {
      map: Record<string, unknown>;
      viewport: { width: number; height: number };
      camera: Required<WorkshopCamera>;
      bodies: unknown[];
      items: unknown[];
      theme: string;
      roofs: boolean;
      canopyFade: boolean;
      fog: boolean;
      sceneMod: string;
      sightMod: string;
    }

    await page.evaluate(async (arg: EvalPayload) => {
      const { map, viewport: vp, camera: cam, bodies: bds, items, theme: th, roofs: showRoofs, canopyFade: fade, fog: useFog, sceneMod, sightMod } = arg;
      const win = window as unknown as { __workshopGame?: { destroy(removeCanvas: boolean): void }; __workshopScene?: unknown };
      if (win.__workshopGame) {
        try { win.__workshopGame.destroy(true); } catch { /* ignore */ }
        win.__workshopGame = undefined;
      }
      const { makeArenaScene } = await import(sceneMod);
      const { initCoreSight } = await import(sightMod);
      const sceneMap = showRoofs ? map : { ...map, roofs: [] };
      const players = fade || useFog
        ? [{ id: 'visitor', name: '', role: 'contestant', x: cam.x, y: cam.y, heading: 0, status: 'active', hp: 100, maxHp: 100 }]
        : [];
      const state = { tick: 1, players, gates: (sceneMap as { gates?: unknown[] }).gates ?? [], items, bodies: bds, traps: [], projectiles: [], effects: [] };
      const eye = useFog || fade ? players[0] : null;
      let readyResolve!: () => void;
      const readyPromise = new Promise<void>((r) => { readyResolve = r; });
      const scene = makeArenaScene({
        sight: await initCoreSight(),
        map: () => sceneMap,
        state: () => state,
        self: () => eye,
        playerId: () => eye?.id ?? 'self',
        palette: () => th,
        directed: () => true,
        follow: () => eye,
        replay: () => false,
        director: {
          step() {},
          viewer: () => eye,
          fog: () => useFog,
          followId: () => eye?.id,
          frame: () => ({ x: cam.x, y: cam.y, zoom: cam.zoom }),
        },
        onFrame() {},
        onReady(s: unknown) { win.__workshopScene = s; readyResolve(); },
        onFire() {},
        frameAlpha: () => 0,
        aim: () => 0,
      });
      const PhaserGlobal = (window as unknown as { Phaser: { Game: new (cfg: unknown) => { destroy(r: boolean): void }; WEBGL: number } }).Phaser;
      win.__workshopGame = new PhaserGlobal.Game({
        type: PhaserGlobal.WEBGL,
        width: vp.width,
        height: vp.height,
        audio: { noAudio: true },
        render: { preserveDrawingBuffer: true },
        scene,
      });
      await readyPromise;
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      // The scene paints its tiles within a budget each frame, so a wide view takes many frames to fill.
      interface Tile { empty: boolean; resolution: number; group: string | null }
      const { tileCache } = win.__workshopScene as { tileCache: { settled: boolean; tiles: Map<string, Tile>; overheadTiles: Map<string, Tile>; groups: Map<string, { visible: boolean }> } };
      const unpainted = (tile: Tile) => !tile.empty && tile.resolution === 0 && (tile.group === null || tileCache.groups.get(tile.group)?.visible);
      const deadline = performance.now() + 30_000;
      while (!tileCache.settled || [...tileCache.tiles.values(), ...tileCache.overheadTiles.values()].some(unpainted)) {
        if (performance.now() > deadline) throw new Error('the scene did not finish painting in 30 seconds');
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
      }
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    }, {
      map: gameMap as unknown as Record<string, unknown>,
      viewport,
      camera,
      bodies,
      items: gameMap.items,
      theme,
      roofs,
      canopyFade,
      fog,
      sceneMod: '/arena-scene.js',
      sightMod: '/shared/sight-core.ts',
    });

    const pngBuf = await page.screenshot({ type: 'png' });
    if (errors.length) {
      throw new Error(`Production renderer page error: ${errors.join('; ')}`);
    }
    return {
      png: new Uint8Array(pngBuf.buffer, pngBuf.byteOffset, pngBuf.byteLength),
      camera,
      renderMs: Number((performance.now() - start).toFixed(2)),
    };
  }

  isRunning(): boolean {
    return this.session !== null;
  }

  async close(): Promise<void> {
    if (this.page) {
      await this.page.close().catch(() => {});
      this.page = null;
    }
    if (this.session) {
      await this.session.close().catch(() => {});
      this.session = null;
    }
    this.lastFingerprint = null;
  }
}
