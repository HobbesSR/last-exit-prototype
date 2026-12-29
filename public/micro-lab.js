import { installDevLab } from './dev/dev-lab.js';
import { openMicroTab, tabElements } from './dev/micro-tabs.js';
import { chrome } from '/interface/chrome.js';
import { createAuthorController, drawLootSite } from './micro-lab-author.js';
import { drawStandIns } from '/map/tools/standins.ts';
import { FEATURES, SITE_COLOURS, HAZARD_COLOURS, PART_FILL, elementPartOutlines } from '/map/tools/drawing.ts';
import { bindNewRegionDialog } from './region-editor-new.js';
import { FAILED_PORTAL } from './region-editor-boundary.js';
import { authoredReferenceErrors, compileAuthoredReference, createAuthoredReference, importBuiltRegion, isAuthoredReference } from '/map/micro/authored-reference.ts';
import { builtMapCollision, builtMapFrame } from '/map/micro/adapter.ts';
import { buildRegion, REGION_TYPES } from '/map/micro/region-types.ts';
import { regionExample, REGION_SHAPES } from '/map/micro/region-examples.ts';
import { drawAllocation, drawDesignGraph, drawOpenings, drawSpans, guidanceNotMet, traceSummary } from '/map/micro/building/draw.ts';
import { briefFromFragment } from '/map/micro/brief-link.ts';
import { PREVIEW_EXPERIMENTS, experimentParameters } from '/map/tools/lab-state.ts';
import { serverExperiments } from '/map/tools/lab/server-experiments.ts';
import { resolveSwatch } from './appearance.js';
import { firstDifference } from '/map/micro/difference.ts';
import { canOccupy } from '/shared/movement.ts';
import { MOVEMENT_KEYS, toggleNearbyGate, walkWithKeys } from './lab-walk.js';
import { downloadJson } from '/interface/download.js';
import { microMetrics } from '/map/micro/metrics.ts';
import { createRegionMask, elementShapes, hunterClearance, portalStands, spreadPoints, validatePortalReach } from '/map/micro/sdk.ts';
import { modalOpen } from '/interface/modal.js';

// Explorer and Editor share this code. The editor's ?editor module URL gives
// each workspace its own live document, history, camera and keyboard state.
const editing = new URL(import.meta.url).searchParams.has('editor');
const $ = tabElements();
const workspace = document.querySelector('main');
const canvas = $('preview'), ctx = canvas.getContext('2d');
let surface = { width: canvas.width, height: canvas.height };
const title = name => name.charAt(0).toUpperCase() + name.slice(1);
const gameTypes = Object.keys(REGION_TYPES);
$('builder')?.replaceChildren(...[...gameTypes].sort().map(name => {
  // The first registered name is the strategy's primary label; later shared entries are aliases.
  const primary = gameTypes.find(type => REGION_TYPES[type] === REGION_TYPES[name]);
  return new Option(primary === name ? title(name) : `${title(name)} (${primary} strategy)`, `region:${name}`, false, name === 'depot');
}));
for (const shape of REGION_SHAPES) if (!['rectangle', 'l', 'hole'].includes(shape.id)) $('region-shape')?.add(new Option(shape.name, shape.id));
canvas.tabIndex = 0;
canvas.addEventListener('pointerdown', () => canvas.focus());
let result = null, collision = null, avatar = null, keys = new Set(), scale = 1, offset = { x: 0, y: 0 }, origin = { x: 0, y: 0 };
/** The buildings the strategy made from designs, held in memory only (17.2.8 M30), and the portal check. */
let traces = [], promise = null, promiseFailures = [], portalRoutes = [], drawn = {};
let zoom = 1, pan = { x: 0, y: 0 }, drag = null;
/**
 * A brief from elsewhere: a Map Lab region's, by link, or a file's (20.5). It is built as the
 * map built it and walked at the game's own scale, until a control makes a new example.
 */
let imported = null;
let importedReference = null, editorWalk = false, editGates = null, viewerBodyProfile = null;
const walkActive = () => !editing || editorWalk;
const editPaused = () => !editing || editorWalk;
const regionType = () => $('builder').value.slice('region:'.length);
/** The lab walks its own examples at cell proportions, and an imported brief at its own. */
const specOf = r => ({ ...r.brief, bodyProfile: author?.isActive() ? author.getBodyProfile() : (viewerBodyProfile ?? (imported ? r.bodyProfile ?? r.brief.bodyProfile : 'cell')) });

/** The lab's example region as a brief: its cells, its ports as portals, and one zone. */
function briefFromControls() {
  const brief = regionExample({ type: regionType(), seed: Number($('seed').value), shape: $('region-shape').value === 'rect' ? 'rectangle' : $('region-shape').value,
    width: Number($('region-width').value), height: Number($('region-height').value), tier: Number($('loot-tier').value), northPortal: $('north-port').checked });
  return $('preview-layouts').checked ? { ...brief, parameters: { ...experimentParameters(PREVIEW_EXPERIMENTS), ...brief.parameters } } : brief;
}
function local(point) { return { x: point.x - origin.x, y: point.y - origin.y }; }
function resetAvatar() {
  if (!result) return;
  const spec = specOf(result), radius = microMetrics(spec).body[$('role').value === 'gladiator' ? 'hunter' : 'contestant'];
  let point = portalStands(spec).find(stand => stand.points.length)?.points[0];
  if (!point || !canOccupy(collision, origin.x + point.x, origin.y + point.y, radius)) point = spreadPoints(createRegionMask(spec), { count: 1, radius, blockers: result.elements.flatMap(e => elementShapes(e, true)) }).points[0];
  if (point && !canOccupy(collision, origin.x + point.x, origin.y + point.y, radius)) point = null;
  if (!point) { avatar = null; return; }
  avatar = { role: $('role').value, x: origin.x + point.x, y: origin.y + point.y };
}
/** Build collision and portal-reach state for a built region without mutating global lab state. */
function buildRegionState(built, found) {
  // A lone region: its portals lead off the map, so it pairs with nothing and isn't composed.
  const map = { cellSize: built.brief.cellSize, regions: [built], pairs: [] };
  const check = validatePortalReach({ ...built.brief, blockers: built.elements.flatMap(e => elementShapes(e)) });
  return {
    result: built,
    traces: found,
    promise: check.errors,
    promiseFailures: check.failures,
    portalRoutes: check.routes,
    origin: builtMapFrame(map).origin,
    collision: builtMapCollision(map),
  };
}
function applyBuiltState(state) {
  const previousOrigin = editorWalk ? origin : null;
  const previousGates = editorWalk ? collision?.gates : null;
  ({ result, traces, promise, promiseFailures, portalRoutes, origin, collision } = state);
  if (editorWalk) {
    if (avatar && previousOrigin) {
      avatar.x += origin.x - previousOrigin.x;
      avatar.y += origin.y - previousOrigin.y;
    }
    editGates = collision.gates;
    collision.gates = editGates.map(gate => {
      const prior = previousOrigin && previousGates?.find(each =>
        Math.hypot((each.x - previousOrigin.x) - (gate.x - origin.x), (each.y - previousOrigin.y) - (gate.y - origin.y)) < 1
        && Math.abs(each.w - gate.w) < 1 && Math.abs(each.h - gate.h) < 1);
      return prior ? { ...gate, open: prior.open } : { ...gate };
    });
  }
}
function buildBriefState(brief) {
  const found = [], built = buildRegion(brief, undefined, trace => found.push(trace));
  return buildRegionState(built, found);
}
/** Install the preview only after the input has been validated and built. */
function showImported(state, note, reference = null, warnings = []) {
  const brief = state.result.brief;
  applyBuiltState(state);
  imported = brief;
  importedReference = reference;
  viewerBodyProfile = null;
  clearHeldKeys(); resetAvatar(); fitView();
  $('download').disabled = false; $('reset').disabled = false;
  $('status').textContent = `${note} Region ${brief.id}, type ${brief.type}, seed ${brief.seed}. Controls generate a new example.`;
  $('edit-region').disabled = false;
  diagnostics(warnings); draw();
}
function generate() {
  imported = importedReference = viewerBodyProfile = null;
  try {
    applyBuiltState(buildBriefState(briefFromControls()));
    keys.clear(); resetAvatar(); fitView(); $('download').disabled = false; $('reset').disabled = false;
    $('status').textContent = `Generated ${regionType()} region from seed ${result.brief.seed}.`;
    $('edit-region').disabled = false;
    diagnostics(); draw();
  } catch (error) { result = collision = avatar = null; traces = []; promise = null; promiseFailures = []; portalRoutes = []; $('buildings').replaceChildren(); $('download').disabled = true; $('edit-region').disabled = true; $('reset').disabled = true; $('status').textContent = `Could not generate this region: ${error.message}`; $('diagnostics').replaceChildren(); $('ports').replaceChildren(); draw(); }
}
function diagnostics(warnings = author?.getWarnings() ?? []) {
  const spec = specOf(result), metrics = microMetrics(spec), unit = spec.cellSize;
  const tuning = ` Region type ${spec.type}: ${traces.length ? 'its strategy built from a design.' : 'no building from a design in this region.'}`;
  $('scale-note').textContent = `Diameters: contestant ${2 * metrics.body.contestant / unit} cells; hunter ${2 * metrics.body.hunter / unit} cells. Doorway ${metrics.doorway / unit} cells; squeeze ${metrics.squeeze / unit} cells.${tuning}`;
  const values = [['Cells', result.manifest.cells], ['Structures', result.manifest.structures], ['Obstacles', result.manifest.obstacles], ['Gates', result.manifest.gates], ['Loot', result.manifest.loot]];
  values.push(['Buildings from designs', traces.length], ['Portal promise', promise.length ? 'broken' : 'kept']);
  for (const kind of new Set(result.coreElements.map(site => site.kind))) values.push([title(kind) + ' sites', result.coreElements.filter(site => site.kind === kind).length]);
  $('diagnostics').replaceChildren(...values.flatMap(([name, value]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = name; dd.textContent = value; return [dt, dd]; }));
  if (result.hazardSites?.length) {
    $('scale-note').textContent += ' Rings mark proposed hazards. Map Lab resolves them with the surrounding regions.';
    for (const [kind, sites] of Map.groupBy(result.hazardSites, site => site.kind)) {
      const name = document.createElement('dt'), count = document.createElement('dd');
      name.textContent = '○ ' + title(kind);
      name.style.color = HAZARD_COLOURS[kind];
      count.textContent = sites.length;
      $('diagnostics').append(name, count);
    }
  }
  const item = (text, className) => { const li = document.createElement('li'); li.textContent = text; if (className) li.className = className; return li; };
  $('ports').replaceChildren(...result.brief.portals.map(p => item(`${p.id}: portal ${p.axis === 'h' ? 'across' : 'down'} from (${p.x}, ${p.y}), ${p.length} cells`)));
  // The portal promise is the one requirement; unmet connections are guidance (17.2.8 M29).
  $('buildings').replaceChildren(...(promise?.length ? promise.map(error => item(`Portal promise broken: ${error}`, 'error')) : []),
    ...warnings.map(text => item(`Warning: ${text}`, 'warning')),
    ...traces.flatMap(trace => [item(traceSummary(trace)), ...guidanceNotMet(trace).map(text => item(text, 'warning'))]));
  portalWarning();
}
/**
 * The editor's standing warning while the portal promise fails (#1738): the reach check runs on
 * every committed edit. The banner stays one line, naming the first failure and a count; the full
 * list is in Region checks, which scrolls (review 1545).
 */
function portalWarning() {
  const banner = $('portal-warning');
  if (!banner) return;
  banner.hidden = !promise?.length;
  if (!promise?.length) return;
  const more = promise.length - 1;
  $('portal-warning-summary').textContent = more ? `${promise[0]} (and ${more} more)` : promise[0];
  banner.dataset.tip = promise.join('\n');
}
$('portal-warning-details')?.addEventListener('click', () => {
  const checks = workspace.querySelector('.editor-diagnostics');
  checks.open = true;
  ($('buildings').querySelector('.error') ?? checks).scrollIntoView({ block: 'nearest' });
});
function project(point) { return { x: offset.x + point.x * scale, y: offset.y + point.y * scale }; }
function worldPoint(point) { return { x: (point.x - offset.x) / scale, y: (point.y - offset.y) / scale }; }
function draw() {
  const { width, height } = surface;
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  ctx.clearRect(0, 0, width, height); ctx.fillStyle = chrome('bg'); ctx.fillRect(0, 0, width, height);
  if (!result) return;
  const spec = specOf(result), cellSize = spec.cellSize;
  drawn = {};
  const bounds = builtBounds(spec), pad = Math.min(44, width / 8, height / 8); scale = zoom * Math.min((width - pad * 2) / bounds.w, (height - pad * 2) / bounds.h); offset = { x: (width - bounds.w * scale) / 2 - bounds.x * scale + pan.x, y: (height - bounds.h * scale) / 2 - bounds.y * scale + pan.y };
  ctx.fillStyle = FEATURES.footprint.color; for (const cell of spec.cells) { const p = project({ x: cell.x * cellSize, y: cell.y * cellSize }); ctx.fillRect(p.x + .5, p.y + .5, cellSize * scale - 1, cellSize * scale - 1); }
  if ($('allocation')?.checked) drawn.allocation = inWorld(drawAllocation);
  if ($('routes')?.checked) for (const route of portalRoutes) { ctx.strokeStyle = route.role === 'hunter' ? FEATURES['hunter-route'].color : FEATURES.route.color; ctx.lineWidth = Math.max(2, route.radius * scale / 4); ctx.beginPath(); route.points.forEach((p, i) => { const q = project(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.stroke(); }
  drawParts();
  if ($('light')?.checked) drawn.lights = drawLight();
  for (const gate of collision.gates) { const p = project(local(gate)); ctx.fillStyle = gate.open ? FEATURES['open-door'].color : PART_FILL.doors; ctx.fillRect(p.x - gate.w * scale / 2, p.y - gate.h * scale / 2, gate.w * scale, gate.h * scale); }
  if (!editing) for (const loot of result.loot) drawLootSite(ctx, loot, project);
  else if (editPaused()) author.drawLoot(ctx);
  for (const site of result.hazardSites ?? []) {
    const { x, y } = project(site);
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    if (site.kind !== 'explosive-barrel') {
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(site.heading) * 12, y + Math.sin(site.heading) * 12);
    }
    ctx.strokeStyle = HAZARD_COLOURS[site.kind];
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  for (const site of result.coreElements) { const p = project(site); ctx.strokeStyle = SITE_COLOURS[site.kind] ?? FEATURES.core.color; ctx.lineWidth = 2; ctx.strokeRect(p.x - 7, p.y - 7, 14, 14); ctx.fillStyle = chrome('text'); ctx.font = `12px ${chrome('font')}`; ctx.textAlign = 'center'; ctx.fillText(site.kind, p.x, p.y - 11); }
  const failing = new Set(promiseFailures.map(failure => failure.portal));
  for (const portal of result.brief.portals) line(gridPoint(portal.x, portal.y, cellSize), gridPoint(portal.x + (portal.axis === 'h' ? portal.length : 0), portal.y + (portal.axis === 'v' ? portal.length : 0), cellSize), failing.has(portal.id) ? FAILED_PORTAL : FEATURES.portal.color, failing.has(portal.id) ? 6 : 4);
  const failedStands = drawFailedStands();
  if (editing) drawn.failedStands = failedStands;
  if ($('spans')?.checked) drawn.spans = inWorld(drawSpans);
  if ($('openings')?.checked) drawn.openings = inWorld(drawOpenings);
  if ($('design-graph')?.checked) drawn.graph = inWorld(drawDesignGraph);
  // Stand-ins read the compiled outline records only, so the walk view and the editor share one drawing.
  if (editing || $('standins')?.checked) {
    const state = editPaused() ? {} : author.standInState();
    if (!state.hidden) drawn.standIns = inWorldDraw(px => drawStandIns(ctx, result.elements, px, { selected: state.selected, selectionColor: chrome('warning') }));
  }
  if (!editPaused()) Object.assign(drawn, author.drawOverlay(ctx));
  if (avatar) { const p = project(local(avatar)); ctx.fillStyle = avatar.role === 'gladiator' ? FEATURES['hunter-walker'].color : FEATURES.walker.color; ctx.beginPath(); ctx.arc(p.x, p.y, walkerRadius() * scale, 0, Math.PI * 2); ctx.fill(); }
}
/** Ring each hunter stand that failed the portal promise, at the hunter's clearance. */
function drawFailedStands() {
  const points = promiseFailures.flatMap(failure => failure.points);
  if (!points.length) return 0;
  const radius = hunterClearance(result.brief.cellSize) * scale;
  ctx.save(); ctx.strokeStyle = FAILED_PORTAL; ctx.fillStyle = FAILED_PORTAL + '33'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
  for (const point of points) { const p = project(point); ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(4, radius), 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  ctx.restore();
  return points.length;
}
function builtBounds(spec) {
  const xs = spec.cells.map(c => c.x), ys = spec.cells.map(c => c.y), x = Math.min(...xs), y = Math.min(...ys);
  return { x: x * spec.cellSize, y: y * spec.cellSize, w: (Math.max(...xs) + 1 - x) * spec.cellSize, h: (Math.max(...ys) + 1 - y) * spec.cellSize };
}
const gridPoint = (x, y, size) => ({ x: x * size, y: y * size });
function line(a, b, colour, width) { const p = project(a), q = project(b); ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
/** Draw the building traces in world units through the shared drawing (`building/draw.ts`), at the preview's projection. */
function inWorldDraw(draw) { ctx.save(); ctx.transform(scale, 0, 0, scale, offset.x, offset.y); try { return draw(1 / scale); } finally { ctx.restore(); } }
function inWorld(drawTraces) { return inWorldDraw(px => drawTraces(ctx, traces, px)); }
/**
 * The built geometry as flat fills by part, through the Map Lab's part sorting and colours
 * (`map/tools/drawing.ts`), so both labs draw the same stand-in geometry (#1705). Gates are drawn
 * from the live collision instead, since the walk view opens and closes them; roofs follow the toggle.
 */
function drawParts() {
  const roofs = $('roofs')?.checked;
  if (roofs) drawn.roofCells = 0;
  // In cell units, as the Map Lab draws them.
  const cellSize = specOf(result).cellSize;
  inWorldDraw(worldPx => {
    ctx.scale(cellSize, cellSize);
    const px = worldPx / cellSize;
    const roofPath = new Path2D();
    for (const element of result.elements) elementPartOutlines(element, cellSize, (part, rings) => {
      if (part === 'doors') return;
      const into = part === 'roofs' ? roofPath : new Path2D();
      for (const ring of rings) { ring.forEach((p, i) => i ? into.lineTo(p.x, p.y) : into.moveTo(p.x, p.y)); into.closePath(); }
      if (part === 'roofs') { if (roofs && element.template.roofs?.length) drawn.roofCells += rings.length; return; }
      ctx.fillStyle = PART_FILL[part]; ctx.fill(into); ctx.strokeStyle = chrome('bg'); ctx.lineWidth = px; ctx.stroke(into);
    });
    // Roofs over every part, at the Map Lab's roof opacity.
    if (roofs) { ctx.globalAlpha = 0.6; ctx.fillStyle = PART_FILL.roofs; ctx.fill(roofPath); }
  });
}
function drawOval({ x, y, rx, ry, angle, hot, core = 0 }, { tint, intensity = 0.35 }, px) {
  const colour = `#${resolveSwatch(tint, 0x1a5cff).toString(16).padStart(6, '0')}`;
  ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
  ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.globalAlpha = 0.5; ctx.strokeStyle = colour; ctx.lineWidth = px; ctx.setLineDash([5 * px, 4 * px]); ctx.stroke();
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(hot, 0, 0, 0, 0, 1);
  gradient.addColorStop(core, colour); gradient.addColorStop(1, `${colour}00`);
  ctx.globalAlpha = Math.min(0.8, intensity * 1.5); ctx.fillStyle = gradient; ctx.fill();
  ctx.restore();
}
/** The light the region's elements draw, as tinted shapes. The lab's geometry is flat colour, so this shows where light is, not how the game looks. */
function drawLight() {
  const fields = result.elements.flatMap(({ x, y, template }) => (template.appearance?.lighting?.fields ?? []).map(field => ({ field, x, y })));
  inWorldDraw(px => {
    for (const { field, x, y } of fields) {
      const { bounds: b, points, oval, falloff = 0 } = field;
      const path = new Path2D();
      if (points) { points.forEach((p, i) => i ? path.lineTo(x + p.x, y + p.y) : path.moveTo(x + p.x, y + p.y)); path.closePath(); }
      else path.rect(x + b.x, y + b.y, b.w, b.h);
      if (oval) {
        // Its own gradient, with the brightest point where the lamp stands.
        drawOval({ ...oval, x: x + oval.x, y: y + oval.y }, field, px);
        continue;
      }
      ctx.fillStyle = ctx.strokeStyle = `#${resolveSwatch(field.tint, 0x1a5cff).toString(16).padStart(6, '0')}`;
      ctx.globalAlpha = Math.min(0.6, field.intensity ?? 0.35); ctx.fill(path);
      ctx.globalAlpha = 0.9; ctx.lineWidth = 1.5 * px; ctx.setLineDash([]); ctx.stroke(path);
      if (falloff > 0) { ctx.globalAlpha = 0.5; ctx.lineWidth = px; ctx.setLineDash([5 * px, 4 * px]); ctx.strokeRect(x + b.x - falloff, y + b.y - falloff, b.w + 2 * falloff, b.h + 2 * falloff); }
    }
  });
  return fields.length;
}
function walkerRadius() { return microMetrics(specOf(result)).body[avatar.role === 'gladiator' ? 'hunter' : 'contestant']; }
function fitView() { zoom = 1; pan = { x: 0, y: 0 }; $('zoom-level').value = '100%'; }
function zoomView(factor, at = { x: surface.width / 2, y: surface.height / 2 }) {
  const next = Math.max(0.5, Math.min(8, zoom * factor)), ratio = next / zoom;
  pan = { x: (pan.x + surface.width / 2 - at.x) * ratio + at.x - surface.width / 2, y: (pan.y + surface.height / 2 - at.y) * ratio + at.y - surface.height / 2 };
  zoom = next; $('zoom-level').value = `${Math.round(zoom * 100)}%`; draw();
}
function canvasPoint(event) { const rect = canvas.getBoundingClientRect(); return { x: (event.clientX - rect.left) * surface.width / rect.width, y: (event.clientY - rect.top) * surface.height / rect.height }; }
$('zoom-in').addEventListener('click', () => zoomView(1.5));
$('zoom-out').addEventListener('click', () => zoomView(1 / 1.5));
$('fit-view').addEventListener('click', () => { fitView(); draw(); });
canvas.addEventListener('wheel', event => { event.preventDefault(); zoomView(Math.exp(-event.deltaY * .002), canvasPoint(event)); }, { passive: false });
let spaceHeld = false;
let usedSpaceToPan = false;
canvas.addEventListener('pointerdown', event => {
  if (!result || (event.button !== 0 && event.button !== 1)) return;
  const point = canvasPoint(event);
  if (event.button === 1) event.preventDefault();
  const placeWalker = event.shiftKey;
  if (event.button === 0 && !spaceHeld && placeWalker && walkActive() && avatar) {
    const x = (point.x - offset.x) / scale + origin.x, y = (point.y - offset.y) / scale + origin.y;
    if (canOccupy(collision, x, y, walkerRadius())) { avatar.x = x; avatar.y = y; $('status').textContent = 'Walker placed on clear ground.'; draw(); }
    else $('status').textContent = 'The walker does not fit there.';
    return;
  }
  if (event.button === 0 && !spaceHeld && !editPaused() && author.onPointerDown(event, point, worldPoint(point))) return;
  if (spaceHeld) usedSpaceToPan = true;
  drag = { point, pan: { ...pan }, pointerId: event.pointerId };
  canvas.classList.add('is-panning');
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  const point = canvasPoint(event);
  if (drag?.pointerId === event.pointerId) { pan = { x: drag.pan.x + point.x - drag.point.x, y: drag.pan.y + point.y - drag.point.y }; draw(); return; }
  if (result && !editPaused()) author.onPointerMove(event, worldPoint(point));
});
function finishPointer(event) {
  if (drag?.pointerId === event.pointerId) { drag = null; canvas.classList.remove('is-panning'); }
  if (!editPaused()) author.onPointerUp(event, event.type !== 'pointerup', result && worldPoint(canvasPoint(event)));
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, finishPointer);
canvas.addEventListener('pointerleave', () => { if (!editPaused()) author.onPointerLeave(); });
canvas.addEventListener('dblclick', event => { if (!editPaused() && author.onDoubleClick()) event.preventDefault(); });
canvas.addEventListener('contextmenu', event => {
  if (editPaused() || !author.isActive()) return;
  event.preventDefault();
  const point = canvasPoint(event);
  author.openMenu(event, point, worldPoint(point));
});
function toggleGate() {
  if (!avatar || !collision) return;
  const status = toggleNearbyGate(collision, avatar, walkerRadius());
  if (status) { $('status').textContent = status; draw(); }
}
walkWithKeys(keys, () => canvas.isConnected && walkActive() && avatar && collision && { map: collision, body: avatar, radius: walkerRadius() }, draw);
addEventListener('keydown', event => {
  if (!canvas.isConnected) return;
  // A modal (the notices among them) has the keyboard: no shortcut, edit or walk under it.
  if (modalOpen() || editing && document.querySelector('dialog[open]')) return;
  if (editing && (event.ctrlKey || event.metaKey) && event.code === 'KeyS' && author?.isActive()) {
    event.preventDefault(); saveDocument(); return;
  }
  if (editing && author?.isActive() && !event.altKey && !event.ctrlKey && !event.metaKey && !event.repeat
    && !event.target.closest?.('input:not([type="checkbox"]), select, textarea, [contenteditable]') && event.code === 'KeyM') {
    setEditorWalk(!editorWalk); event.preventDefault(); return;
  }
  if (editorWalk && editPaused() && event.code === 'Escape') {
    if (event.defaultPrevented) return;
    setEditorWalk(false); event.preventDefault(); return;
  }
  if (!editPaused() && author.isActive() && !event.target.closest?.('input, select, textarea, [contenteditable]')) {
    if (event.code === 'Space' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      spaceHeld = true;
      // A control keeps its ordinary Space activation unless a canvas pan takes over.
      if (event.target === canvas || usedSpaceToPan) event.preventDefault();
      return;
    }
    if (author.onKeyDown(event)) { event.preventDefault(); return; }
  }
  if (!walkActive() || document.activeElement !== canvas || event.altKey || event.ctrlKey || event.metaKey) return;
  if (MOVEMENT_KEYS.includes(event.code)) { keys.add(event.code); event.preventDefault(); }
  if (event.code === 'KeyE' && !event.repeat) toggleGate();
});
addEventListener('keyup', event => {
  keys.delete(event.code);
  if (event.code === 'Space') {
    if (usedSpaceToPan) event.preventDefault();
    spaceHeld = usedSpaceToPan = false;
  }
});
function clearHeldKeys() {
  keys.clear();
  spaceHeld = usedSpaceToPan = false;
}
canvas.addEventListener('blur', clearHeldKeys);
workspace.addEventListener('labhide', clearHeldKeys);
addEventListener('blur', clearHeldKeys);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearHeldKeys(); });
document.addEventListener('focusin', () => keys.clear());
const author = editing ? createAuthorController({
  $,
  getCellSize: () => result.brief.cellSize,
  project,
  setStatus: text => { $('status').textContent = text; },
  draw,
  prepareCompiled: ({ result, traces }) => buildRegionState(result, traces),
  failingPortals: () => new Set(promiseFailures.map(failure => failure.portal)),
  fitView() { fitView(); draw(); },
  applyCompiled(compiled, statusText, prebuiltState = null) {
    applyBuiltState(prebuiltState ?? buildRegionState(compiled.result, compiled.traces));
    $('download').disabled = false;
    $('walk-mode').disabled = false;
    $('status').textContent = compiled.warnings.length ? `${statusText} ${compiled.warnings.length} warning(s) in Region checks.` : statusText;
    diagnostics();
    draw();
  },
}) : null;

function syncEditorWalkUi() {
  if (workspace.isConnected) document.body.classList.toggle('is-walking', editorWalk);
  $('walk-mode').setAttribute('aria-pressed', String(editorWalk));
  $('editor-walk-controls').hidden = $('walk-note').hidden = !editorWalk;
  $('author-hint').hidden = editorWalk;
  $('walk-note').textContent = 'WASD or arrows to move, E to operate doors, Shift-click to place the walker and Esc to return to editing.';
  $('pan-note').textContent = editorWalk ? 'Drag to pan' : 'Space + drag to pan';
  canvas.setAttribute('aria-label', editorWalk ? 'Region walking canvas' : 'Region editing canvas');
  if (editorWalk) canvas.setAttribute('aria-describedby', 'walk-note');
  else canvas.removeAttribute('aria-describedby');
  for (const controls of workspace.querySelectorAll('[data-edit-only]')) controls.inert = editorWalk;
}

function setEditorWalk(active, focus = true) {
  if (editorWalk === active) return;
  if (active && (drag || author.isPointerEditing())) return;
  clearHeldKeys();
  if (active) author?.enterWalkMode();
  editorWalk = active;
  syncEditorWalkUi();
  if (active) {
    editGates = collision.gates;
    collision.gates = editGates.map(gate => ({ ...gate }));
    resetAvatar();
  } else {
    collision.gates = editGates;
    editGates = avatar = null;
  }
  if (focus) (active ? canvas : $('walk-mode')).focus();
  draw();
}
$('walk-mode')?.addEventListener('click', () => setEditorWalk(!editorWalk));

$('edit-region')?.addEventListener('click', async () => {
  const state = {
    tool: 'region-editor', version: 1, document: importedReference ?? result,
    bodyProfile: specOf(result).bodyProfile ?? 'live',
  };
  try {
    const editor = await openMicroTab('/dev/micro/editor');
    if (editor) await editor.setState(state);
  } catch (error) {
    if (error.name === 'AbortError') return;
    $('status').textContent = `Could not open the editor: ${error.message}. Use Download JSON and open the file in the editor.`;
  }
});
$('generate')?.addEventListener('click', generate);
$('reset')?.addEventListener('click', () => { if (result) { resetAvatar(); draw(); if (editorWalk) canvas.focus(); } });
$('role')?.addEventListener('change', () => { if (result) { resetAvatar(); draw(); if (editorWalk) canvas.focus(); } });
for (const id of ['roofs', 'light', 'routes', 'design-graph', 'allocation', 'spans', 'openings', 'standins']) $(id)?.addEventListener('change', draw);
for (const id of ['builder', 'region-shape', 'region-width', 'region-height', 'seed', 'loot-tier', 'north-port', 'preview-layouts']) $(id)?.addEventListener('change', generate);

function saveDocument() {
  const payload = author?.getDownloadPayload();
  if (payload) {
    // A save may break the promise, but only on purpose, and the file says so (#1738).
    const broken = promise?.length ? [...promise] : null;
    if (broken && !confirm(`The portal promise is not met:\n${broken.join('\n')}\n\nSave anyway? The file will record that it failed.`)) {
      $('status').textContent = 'Save cancelled: the portal promise is not met.';
      return;
    }
    // The record goes on the fill the check ran for; a stale one on any fill is dropped.
    const fills = payload.data.fills.map(({ portalPromiseBroken: _stale, ...fill }) =>
      broken && fill.name === payload.fillName ? { ...fill, portalPromiseBroken: broken } : fill);
    downloadJson(payload.filename, { ...payload.data, fills }, 2);
    author.markSaved(payload.data);
    $('status').textContent = payload.draggingUnsaved
      ? `Downloaded ${payload.filename} without the drag in progress.` : `Downloaded ${payload.filename}.`;
  } else if (result) {
    const name = importedReference ? 'authored' : 'region';
    downloadJson(`${name}-${result.brief.type}-${result.brief.seed}.json`, importedReference ?? result, 2);
  }
}
$('download').addEventListener('click', saveDocument);
if (editing) addEventListener('beforeunload', event => {
  if (!author.isDirty()) return;
  event.preventDefault();
  event.returnValue = true;
});
const debugView = () => structuredClone({ mode: editing ? 'author' : 'generate', authored: author?.debugState() ?? null, result, imported: imported?.id ?? null, buildings: traces, promise, promiseFailures, portalRoutes, drawn, portalWarning: editing ? !$('portal-warning').hidden : null, view: { zoom, pan, scale, offset, origin, ...surface }, walkerRadius: avatar ? walkerRadius() : null, avatar: avatar && { x: avatar.x, y: avatar.y, role: avatar.role }, collision: collision && { obstacles: collision.obstacles.length, gates: collision.gates.length, openGates: collision.gates.filter(g => g.open).length } });

function prepareAuthoredReference(reference) {
  const errors = authoredReferenceErrors(reference);
  if (errors.length) throw new Error(errors.join(' '));
  const compiled = compileAuthoredReference(reference);
  return { compiled, state: buildRegionState(compiled.result, compiled.traces) };
}

function openEditorDocument(data, bodyProfile, isNew = false) {
  let reference;
  if (isAuthoredReference(data)) reference = data;
  else if (data?.version === 'region-2') reference = importBuiltRegion(data, bodyProfile);
  else if (data && !data.version && typeof data.type === 'string' && Array.isArray(data.zones)) reference = createAuthoredReference(data);
  else throw new Error('Choose an authored region, generated region, or region brief JSON.');
  const { compiled, state } = prepareAuthoredReference(reference);
  if (author.isDirty() && !confirm('Replace the current region and discard unsaved changes?')) return false;
  setEditorWalk(false, false);
  keys.clear();
  avatar = null;
  fitView();
  author.enter(reference, compiled, state, isNew);
  return true;
}
if (editing) bindNewRegionDialog(brief => openEditorDocument(brief, undefined, true));
$('import').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (editing) openEditorDocument(data);
    else if (isAuthoredReference(data)) {
      const { compiled, state } = prepareAuthoredReference(data);
      showImported(state, `Loaded ${file.name}.`, data, compiled.warnings);
    } else if (data?.version === 'region-2' && Number.isInteger(data.manifest?.authoredPlaceables) && Number.isInteger(data.manifest?.authoredPolygons)) {
      // The authored compiler's counts identify a snapshot which has no builder recipe.
      const errors = authoredReferenceErrors(importBuiltRegion(data));
      if (errors.length) throw new Error(errors.join(' '));
      showImported(buildRegionState(data, []), `Loaded ${file.name} as an authored snapshot.`);
    } else if (data?.version === 'region-workshop-case-1' && data.case?.brief) {
      const state = buildBriefState(data.case.brief);
      showImported(state, `Loaded workshop case ${data.case.label || data.case.id || file.name}.`);
    } else if (data?.version === 'region-2' || (data && !data.version && typeof data.type === 'string' && Array.isArray(data.zones))) {
      const state = buildBriefState(data.version ? data.brief : data);
      const difference = data.version ? firstDifference(state.result, data) : null;
      showImported(state, `Loaded ${file.name}.`);
      if (difference) $('status').textContent += ` Rebuilt from its brief, it differs from the file at ${difference}.`;
    } else throw new Error('Choose an authored region, generated region, or region brief JSON.');
  } catch (error) { $('status').textContent = `Import rejected: ${error.message}`; }
  finally { event.target.value = ''; }
});
/** A link's brief (`#brief=`) or workshop state (`#state=`), from Map Lab or Region Workshop (20.5, 22.8). */
async function openLinked() {
  try {
    const brief = await briefFromFragment(location.hash);
    if (brief) {
      showImported(buildBriefState(brief), 'Opened from a link.');
      return true;
    }
    return false;
  } catch (error) { $('status').textContent = `Import rejected: the link's brief can't be read (${error.message}).`; return false; }
}
if (!editing) addEventListener('hashchange', event => {
  if (canvas.isConnected && new URL(event.oldURL).pathname === location.pathname && location.hash.startsWith('#brief=')) void openLinked();
});
// Draw in CSS pixels while retaining a full-resolution backing store. This keeps
// labels, strokes, zoom and pointer projection consistent across display scales.
function resizePreview() {
  const { width, height } = canvas.getBoundingClientRect(), ratio = devicePixelRatio || 1;
  if (width < 1 || height < 1) return;
  const pixelsWide = Math.round(width * ratio), pixelsHigh = Math.round(height * ratio);
  if (surface.width === width && surface.height === height && canvas.width === pixelsWide && canvas.height === pixelsHigh) return;
  surface = { width, height }; canvas.width = pixelsWide; canvas.height = pixelsHigh; draw();
}
new ResizeObserver(resizePreview).observe(canvas);
addEventListener('resize', resizePreview);
// Moving between monitors or changing browser zoom can change DPR without changing
// the canvas's CSS box. Rearm the query for the new display scale after each change.
function watchDisplayScale() {
  matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => {
    resizePreview(); watchDisplayScale();
  }, { once: true });
}
watchDisplayScale();
const overlayIds = ['roofs', 'light', 'routes', 'design-graph', 'allocation', 'spans', 'openings', 'standins'].filter(id => $(id));
const tool = editing ? 'region-editor' : 'micro';
let extra = {};
function currentView() {
  // An imported authored snapshot has geometry but no builder recipe.
  const snapshot = result && Number.isInteger(result.manifest?.authoredPlaceables) && Number.isInteger(result.manifest?.authoredPolygons);
  const document = author?.getDownloadPayload()?.data ?? importedReference ?? (snapshot ? importBuiltRegion(result) : null);
  const source = document ? { document } : result ? { brief: result.brief } : {};
  return {
    ...extra, tool, version: 1, ...source,
    ...(editing ? { walk: editorWalk, fill: Number($('author-fill-select').value) } : {
      example: { ...extra.example, ...Object.fromEntries(['builder', 'seed', 'region-shape', 'region-width', 'region-height', 'loot-tier'].map(id => [id, $(id).value])), 'north-port': $('north-port').checked, 'preview-layouts': $('preview-layouts').checked },
    }),
    role: $('role').value, bodyProfile: result ? specOf(result).bodyProfile ?? 'live' : 'live',
    overlays: { ...extra.overlays, ...Object.fromEntries(overlayIds.map(id => [id, $(id).checked])) },
    camera: { ...extra.camera, zoom, ...pan },
    walker: avatar && local(avatar),
    gates: collision?.gates.map(gate => gate.open) ?? [],
  };
}

function applyView(state) {
  const { brief, document, camera, overlays = {}, walker, gates, bodyProfile, role = 'contestant', ...other } = state;
  if (!['contestant', 'gladiator'].includes(role)) throw new Error('Unknown walker role');
  if (camera && (![camera.x, camera.y, camera.zoom].every(Number.isFinite) || camera.zoom < 0.5 || camera.zoom > 8)) {
    throw new Error('Invalid preview camera');
  }
  if (walker && ![walker.x, walker.y].every(Number.isFinite)) throw new Error('Invalid walker position');
  if (gates && (!Array.isArray(gates) || gates.some(open => typeof open !== 'boolean'))) throw new Error('Invalid gate states');
  if (editing) {
    if (document ?? brief) {
      if (!openEditorDocument(document ?? brief, bodyProfile)) throw new DOMException('Import cancelled', 'AbortError');
    } else {
      if (author.isDirty() && !confirm('Replace the current region and discard unsaved changes?')) throw new DOMException('Import cancelled', 'AbortError');
      setEditorWalk(false, false);
      author.clear();
      result = collision = avatar = null;
      traces = []; promise = null; promiseFailures = []; portalRoutes = [];
      $('buildings').replaceChildren(); $('diagnostics').replaceChildren(); $('ports').replaceChildren();
      portalWarning();
    }
    if (state.fill > 0 && state.fill < $('author-fill-select').options.length) {
      $('author-fill-select').value = String(state.fill);
      $('author-fill-select').dispatchEvent(new Event('change'));
    }
    if (state.walk && result) setEditorWalk(true, false);
  } else if (document) {
    const prepared = prepareAuthoredReference(document);
    showImported(prepared.state, 'Opened authored state.', document, prepared.compiled.warnings);
  } else {
    if (!Array.isArray(brief?.cells)) throw new Error('Missing region brief');
    const built = buildBriefState(brief);
    const note = state.tool === 'region-workshop'
      ? state.label ? `Opened workshop case: ${state.label}.` : 'Opened from a workshop link.'
      : 'Opened from a link.';
    showImported(built, note);
  }
  if (!editing && state.example) {
    for (const id of ['builder', 'seed', 'region-shape', 'region-width', 'region-height', 'loot-tier']) {
      if (typeof state.example[id] === 'string') $(id).value = state.example[id];
    }
    // A state saved before a box existed was built with it off, whatever this server ticks.
    $('north-port').checked = state.example['north-port'] === true;
    $('preview-layouts').checked = state.example['preview-layouts'] === true;
  }
  viewerBodyProfile = bodyProfile === 'cell' || bodyProfile === 'live' ? bodyProfile : null;
  $('role').value = role;
  for (const id of overlayIds) if (typeof overlays[id] === 'boolean') $(id).checked = overlays[id];
  if (camera) {
    zoom = camera.zoom;
    pan = { x: camera.x, y: camera.y };
    $('zoom-level').value = `${Math.round(zoom * 100)}%`;
  }
  if (walkActive()) {
    collision.gates.forEach((gate, i) => { if (gates?.[i] !== undefined) gate.open = gates[i]; });
    resetAvatar();
    if (walker) avatar = { role, x: origin.x + walker.x, y: origin.y + walker.y };
  }
  extra = { ...other, camera, overlays };
  draw();
}

if (!editing) {
  // Ticked when this server plays every preview experiment, as `npm run dev:preview` does.
  const served = await serverExperiments();
  $('preview-layouts').checked = Object.entries(PREVIEW_EXPERIMENTS).every(([name, value]) => served[name] === value);
}
installDevLab({
  tool, tools: editing ? [tool] : [tool, 'region-workshop'], ownsState: true,
  activate: () => { window.microLabDebug = debugView; },
  getState: currentView, setState: applyView,
  describe: () => ({
    id: result?.brief.id, type: result?.brief.type, seed: result?.brief.seed,
    elements: result?.elements.length ?? 0, loot: result?.loot.length ?? 0,
    warnings: author?.getWarnings() ?? [], portalErrors: promise, walker: avatar && local(avatar),
    status: $('status').textContent,
  }),
  capture: () => canvas.toDataURL(),
  report: message => { $('status').textContent = `Import rejected: ${message}`; },
  start: async () => {
    if (!editing && !await openLinked()) generate();
  },
});
