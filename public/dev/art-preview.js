// Mount the real arena renderer for deterministic art tools and witnesses (22.8).
import { makeArenaScene } from '../arena-scene.js';
import { normalizeArtState } from '../art-state.js';
import { createArtScene, createWitnessScene, defaultArtProbes } from './art-scene.js';
import { resolveArtOptions, resolveObstacleAppearance, resolveBuildingAppearance, resolveGroundAppearance } from '../appearance.js';
import { lightingFields } from '../map-light.js';
import { assessContrast, ROLE_TIERS } from '../readability.js';
import { mix, css } from '../palette.js';
import { playerZoom } from '../../shared/view.ts';

export async function mountArtPreview(host, { viewport = { width: 1200, height: 800 }, fixture, initial = false, profile = false } = {}) {
  const witnessData = fixture || createWitnessScene();
  const playZoom = playerZoom(viewport.width, viewport.height);
  const fixedNow = 600;
  if (profile) { const profiler = await import('../../shared/profiler.ts'); profiler.enable(); }
  const f = {
    map: witnessData.map,
    state: witnessData.state,
    palette: 'prototype',
    lighting: true,
    wear: true,
    overrides: {},
    roofMode: 'auto',
    directed: true,
    fog: false,
    followId: 'self',
    camera: { x: 620, y: 450, zoom: playZoom },
    aim: -0.25,
    frameAlpha: 0,
    scene: null,
  };
  const { initCoreSight } = await import('/shared/sight-core.ts');
  const api = {
    sight: await initCoreSight(),
    map: () => f.map,
    state: () => f.state,
    self: () => f.state.players.find(p => p.id === 'self') || null,
    playerId: () => 'self',
    palette: () => f.palette,
    artOptions: () => ({ lighting: f.lighting, wear: f.wear, overrides: f.overrides }),
    directed: () => f.directed,
    follow: () => f.followId ? f.state.players.find(p => p.id === f.followId) || null : null,
    replay: () => false,
    onFrame() {},
    onReady(scene) { f.scene = scene; },
    onFire() {},
    frameAlpha: () => f.frameAlpha,
    aim: () => f.aim,
    director: {
      frame: () => ({ x: f.camera.x, y: f.camera.y, zoom: f.camera.zoom }),
      step() {},
      fog: () => f.fog,
      followId: () => f.followId,
      viewer: () => f.fog && f.followId ? f.state.players.find(p => p.id === f.followId) || null : null,
      setFollow(id) { f.followId = id; },
      pan(dx, dy) { f.camera.x += dx; f.camera.y += dy; },
      zoomAt(factor) { f.camera.zoom *= factor; },
    },
  };
  f.game = new Phaser.Game({
    type: Phaser.WEBGL,
    parent: host,
    width: viewport.width,
    height: viewport.height,
    audio: { noAudio: true },
    render: { preserveDrawingBuffer: true },
    scene: makeArenaScene(api),
  });

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Art renderer did not become ready')), 30000);
    const check = () => {
      if (f.scene?.ready && f.scene.actors.size > 0) { clearTimeout(timeout); resolve(); }
      else requestAnimationFrame(check);
    };
    check();
  });
  const s = f.scene;
  s.scene.pause();

  const realNow = performance.now.bind(performance);
  let fakeClock = realNow();
  f.step = (delta = 16, now = fixedNow) => {
    fakeClock = Math.max(fakeClock, realNow()) + delta;
    performance.now = () => fakeClock;
    try {
      s.update(now, delta);
      if (f.roofMode !== 'auto') for (const group of s.roofs.values()) {
        group.alpha = f.roofMode === 'open' ? 0 : 1;
        group.visible = f.roofMode === 'closed';
      }
      if (f.roofMode !== 'auto') s.tileCache.update(s.cameras.main);
    } finally {
      performance.now = realNow;
    }
  };
  f.settle = async ({ palette, lighting, wear, overrides, directed, fog, followId, camera, selfPos, aim, frameAlpha = 0, now = fixedNow, roofSteps = 30 } = {}) => {
    const nextPalette = palette || f.palette;
    const nextLighting = lighting !== undefined ? lighting : f.lighting;
    const nextWear = wear !== undefined ? wear : f.wear;
    if (nextPalette !== f.palette || nextLighting !== f.lighting || nextWear !== f.wear || overrides !== undefined && JSON.stringify(overrides) !== JSON.stringify(f.overrides)) {
      f.palette = nextPalette;
      f.lighting = nextLighting;
      f.wear = nextWear;
      if (overrides !== undefined) f.overrides = structuredClone(overrides);
      s.setArtOptions({ palette: nextPalette, lighting: nextLighting, wear: nextWear, overrides: f.overrides });
    }
    if (directed !== undefined) f.directed = directed;
    if (fog !== undefined) f.fog = fog;
    if (followId !== undefined) f.followId = followId;
    if (aim !== undefined) f.aim = aim;
    if (camera) f.camera = { ...f.camera, ...camera };
    if (frameAlpha !== undefined) f.frameAlpha = frameAlpha;
    if (selfPos) {
      const me = f.state.players.find(p => p.id === 'self');
      const body = f.state.bodies.find(b => b.actorId === 'self');
      if (me) { me.x = selfPos.x; me.y = selfPos.y; }
      if (body) { body.x = selfPos.x; body.y = selfPos.y; body.generation++; }
    }
    s.cutTo();
    // Step a monotonic deterministic clock so `noteFrame()` advances `insideBlend` and roof fades
    // through the real renderer (`arena-scene.js`) without overriding `insideBlend` or `roof.alpha`.
    for (let i = 0; i < roofSteps; i++) {
      f.step(50, now);
    }
    for (let guard = 0; guard < 120; guard++) {
      f.step(16, now);
      const tilesDone = [...s.tileCache.tiles.values()].every(t => t.empty || t.resolution > 0);
      const overheadDone = [...s.tileCache.overheadTiles.values()].every(t => !s.tileCache.groups.get(t.group)?.visible || t.empty || t.resolution > 0);
      if (s.tileCache.settled && tilesDone && overheadDone) break;
    }
    // Wait one animation frame so Phaser's WebGL pipeline flushes the scene to the drawingBuffer.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  };

  f.pixelAtWorld = (wx, wy) => {
    const c = s.cameras.main, gl = f.game.renderer.gl, rgba = new Uint8Array(4);
    const viewX = c.scrollX + c.width / 2 - c.width / (2 * c.zoom);
    const viewY = c.scrollY + c.height / 2 - c.height / (2 * c.zoom);
    const px = Math.round((wx - viewX) * c.zoom);
    const py = Math.round((wy - viewY) * c.zoom);
    gl.readPixels(px, gl.drawingBufferHeight - py - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    return { px, py, rgb: [rgba[0], rgba[1], rgba[2]], alpha: rgba[3], hex: (rgba[0] << 16) | (rgba[1] << 8) | rgba[2] };
  };

  // Sample a small neighborhood around (wx, wy) to find the strongest contrast pixel (e.g. a 2px stroke or highlight).
  f.patchExtremaAtWorld = (wx, wy, radiusPx = 3) => {
    const c = s.cameras.main, gl = f.game.renderer.gl;
    const viewX = c.scrollX + c.width / 2 - c.width / (2 * c.zoom);
    const viewY = c.scrollY + c.height / 2 - c.height / (2 * c.zoom);
    const cx = Math.round((wx - viewX) * c.zoom);
    const cy = Math.round((wy - viewY) * c.zoom);
    const size = radiusPx * 2 + 1;
    const data = new Uint8Array(size * size * 4);
    gl.readPixels(cx - radiusPx, gl.drawingBufferHeight - (cy + radiusPx) - 1, size, size, gl.RGBA, gl.UNSIGNED_BYTE, data);
    const samples = [];
    for (let i = 0; i < data.length; i += 4) {
      samples.push((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    }
    return samples;
  };

  let currentState = normalizeArtState();
  let sceneKey = JSON.stringify(['witness', undefined, undefined, undefined]);
  let sceneData = { ...witnessData, probes: defaultArtProbes() };
  let originalSelf = { ...f.state.players.find(player => player.id === 'self') };
  let pending = Promise.resolve();
  const grayPixel = document.createElement('canvas'); grayPixel.width = 1; grayPixel.height = 1;
  const grayContext = grayPixel.getContext('2d', { willReadFrequently: true });

  function displayColor(hex) {
    if (!currentState.grayscale || hex == null) return hex;
    grayContext.clearRect(0, 0, 1, 1); grayContext.filter = 'grayscale(1)';
    grayContext.fillStyle = css(hex); grayContext.fillRect(0, 0, 1, 1);
    const rgba = grayContext.getImageData(0, 0, 1, 1).data;
    return (rgba[0] << 16) | (rgba[1] << 8) | rgba[2];
  }

  function surfacePrediction(x, y) {
    const options = { palette: f.palette, lighting: f.lighting, wear: f.wear, overrides: f.overrides };
    let fill = resolveArtOptions(options).ink.ground;
    const building = f.map.buildings.find(item => x >= item.x && x <= item.x + item.w && y >= item.y && y <= item.y + item.h);
    if (building) fill = resolveBuildingAppearance(building, f.map.appearance, options).floorFill;
    for (const item of resolveGroundAppearance(f.map.appearance, options)) for (const op of item.ops || []) {
      if (op.op === 'fillRect' && x >= op.x && x <= op.x + op.w && y >= op.y && y <= op.y + op.h) {
        fill = mix(fill, op.color, op.alpha ?? 1);
      }
    }
    return fill;
  }

  function sampleProbe(probe) {
    const { x, y } = probe;
    const options = { palette: f.palette, lighting: f.lighting, wear: f.wear, overrides: f.overrides,
      buildingsById: new Map(f.map.buildings.map(building => [building.id, building])) };
    const contains = item => item.r
      ? Math.hypot(x - item.x, y - item.y) <= item.r
      : x >= item.x && x <= item.x + item.w && y >= item.y && y <= item.y + item.h;
    const obstacle = f.map.obstacles.find(item => probe.obstacleId ? item.id === probe.obstacleId : contains(item));
    const building = f.map.buildings.find(item => probe.buildingId ? item.id === probe.buildingId : contains(item));
    let predicted = { fill: surfacePrediction(x, y), stroke: null, source: 'ground appearance operations' };
    if (obstacle) {
      const resolved = resolveObstacleAppearance(obstacle, f.map.appearance, options);
      predicted = { fill: resolved.fill, stroke: resolved.outline, source: `obstacle ${obstacle.id}` };
    } else if (building) {
      const resolved = resolveBuildingAppearance(building, f.map.appearance, options);
      const roof = [...f.scene.roofs.entries()].find(([id]) => id === building.id || f.map.roofs?.some(item => item.id === id && item.buildingId === building.id))?.[1];
      predicted = { fill: roof?.visible && roof.alpha > 0 ? resolved.roofFill : resolved.floorFill,
        stroke: resolved.roofRim, source: `building ${building.id}` };
    }
    const tier = probe.tier ?? ROLE_TIERS[probe.role] ?? ROLE_TIERS.cover;
    const substrate = probe.substrate || { x: x + 35, y: y + 35 };
    const rendered = visibleSample(x, y);
    const substrateSample = visibleSample(substrate.x, substrate.y);
    const predictedSubstrate = surfacePrediction(substrate.x, substrate.y);
    return { ...probe, tier, rendered: rendered ? { ...rendered, css: css(rendered.hex) } : null,
      predicted: { ...predicted, css: css(predicted.fill), displayFill: displayColor(predicted.fill), displayStroke: displayColor(predicted.stroke) },
      substrate: { ...substrate, hex: substrateSample?.hex ?? null, css: substrateSample ? css(substrateSample.hex) : null,
        predicted: predictedSubstrate, displayPredicted: displayColor(predictedSubstrate), rawHex: substrateSample?.rawHex ?? null },
      assessment: rendered && substrateSample ? assessContrast({ fill: rendered.hex, substrate: substrateSample.hex, tier }) : null,
      predictedAssessment: assessContrast({ fill: displayColor(predicted.fill), stroke: displayColor(predicted.stroke), substrate: displayColor(predictedSubstrate), tier }),
    };
  }

  function visibleSample(x, y) {
    const camera = f.scene.cameras.main;
    const left = camera.scrollX + camera.width / 2 - camera.width / (2 * camera.zoom);
    const top = camera.scrollY + camera.height / 2 - camera.height / (2 * camera.zoom);
    const px = Math.round((x - left) * camera.zoom), py = Math.round((y - top) * camera.zoom);
    if (px < 0 || py < 0 || px >= f.game.canvas.width || py >= f.game.canvas.height) return null;
    const sample = f.pixelAtWorld(x, y);
    const hex = displayColor(sample.hex);
    return { ...sample, rawHex: sample.hex, hex, rgb: [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255] };
  }

  function describe() {
    return { state: structuredClone(currentState), scene: currentState.scene, seed: f.map.seed,
      viewport: { width: viewport.width, height: viewport.height }, dpr: devicePixelRatio,
      view: { ...f.camera }, fog: f.fog, roofs: f.roofMode, grayscale: Boolean(currentState.grayscale),
      probes: (currentState.probes ?? sceneData.probes ?? []).map(sampleProbe),
      fields: structuredClone(lightingFields(f.map.appearance, { overrides: f.overrides })),
      comparisons: structuredClone(sceneData.comparisons || []),
    };
  }

  async function renderCurrent(state) {
    const key = JSON.stringify([state.scene, state.kit, state.tier, state.seed]);
    if (key !== sceneKey) {
      sceneData = createArtScene(state);
      f.map = sceneData.map; f.state = sceneData.state;
      originalSelf = { ...f.state.players.find(player => player.id === 'self') };
      f.scene.buildMap();
      sceneKey = key;
    }
    currentState = state;
    f.roofMode = state.roofs;
    f.game.canvas.style.filter = state.grayscale ? 'grayscale(1)' : '';
    await f.settle({ palette: state.theme, lighting: state.lighting, wear: state.wear, overrides: state.overrides,
      directed: true, fog: state.fog, followId: 'self', camera: state.view, selfPos: state.selfPos ?? originalSelf });
    return describe();
  }

  const preview = {
    fixture: f,
    render(input) {
      const state = normalizeArtState(input);
      pending = pending.catch(() => {}).then(() => renderCurrent(state));
      return pending;
    },
    describe,
    async capture() {
      await pending;
      const canvas = f.game.canvas;
      if (!currentState.grayscale) return canvas.toDataURL('image/png');
      const copy = document.createElement('canvas'); copy.width = canvas.width; copy.height = canvas.height;
      const context = copy.getContext('2d'); context.filter = 'grayscale(1)'; context.drawImage(canvas, 0, 0);
      return copy.toDataURL('image/png');
    },
    pixelAtWorld: f.pixelAtWorld,
    patchExtremaAtWorld: f.patchExtremaAtWorld,
    worldAtPixel(x, y) { const point = f.scene.cameras.main.getWorldPoint(x, y); return { x: point.x, y: point.y }; },
    async resize(width, height) {
      viewport.width = width; viewport.height = height; f.game.scale.resize(width, height);
      return preview.render(currentState);
    },
    destroy() { f.game.destroy(true); },
  };
  if (initial) await preview.render(initial);
  return preview;
}
