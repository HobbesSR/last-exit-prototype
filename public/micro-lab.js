import { createAuthorController } from './micro-lab-author.js';
import { authoredReferenceErrors, compileAuthoredReference, isAuthoredReference } from '/map/micro/authored-reference.ts';
import { builtMapCollision, builtMapFrame } from '/map/micro/adapter.ts';
import { buildRegion, REGION_TYPES } from '/map/micro/region-types.ts';
import { regionExample, REGION_SHAPES } from '/map/micro/region-examples.ts';
import { drawAllocation, drawDesignGraph, drawOpenings, drawSpans, guidanceNotMet, traceSummary } from '/map/micro/building/draw.ts';
import { briefFromFragment } from '/map/micro/brief-link.ts';
import { firstDifference } from '/map/micro/difference.ts';
import { canOccupy } from '/shared/movement.ts';
import { MOVEMENT_KEYS, toggleNearbyGate, walkWithKeys } from './lab-walk.js';
import { downloadJson } from '/download.js';
import { microMetrics } from '/map/micro/metrics.ts';
import { createRegionMask, elementShapes, portalStands, spreadPoints, validatePortalReach } from '/map/micro/sdk.ts';
import { outline, transform } from '/shared/shape.ts';

const $ = id => document.getElementById(id);
const canvas = $('preview'), ctx = canvas.getContext('2d');
let surface = { width: canvas.width, height: canvas.height };
const title = name => name.charAt(0).toUpperCase() + name.slice(1);
const gameTypes = Object.keys(REGION_TYPES);
$('builder').replaceChildren(...[...gameTypes].sort().map(name => {
  // The first registered name is the strategy's primary label; later shared entries are aliases.
  const primary = gameTypes.find(type => REGION_TYPES[type] === REGION_TYPES[name]);
  return new Option(primary === name ? title(name) : `${title(name)} (${primary} strategy)`, `region:${name}`, false, name === 'depot');
}));
for (const shape of REGION_SHAPES) if (!['rectangle', 'l', 'hole'].includes(shape.id)) $('region-shape').add(new Option(shape.name, shape.id));
canvas.tabIndex = 0;
canvas.addEventListener('pointerdown', () => canvas.focus());
let result = null, collision = null, avatar = null, keys = new Set(), scale = 1, offset = { x: 0, y: 0 }, origin = { x: 0, y: 0 };
/** The buildings the strategy made from designs, held in memory only (17.2.8 M30), and the portal check. */
let traces = [], promise = null, portalRoutes = [], drawn = {};
let zoom = 1, pan = { x: 0, y: 0 }, drag = null;
/**
 * A brief from elsewhere: a Map Lab region's, by link, or a file's (20.5). It is built as the
 * map built it and walked at the game's own scale, until a control makes a new example.
 */
let imported = null;
let importedProfile = null;
const regionType = () => $('builder').value.slice('region:'.length);
/** The lab walks its own examples at cell proportions, and an imported brief at its own. */
const specOf = r => ({ ...r.brief, bodyProfile: author.isActive() ? author.getBodyProfile() : (imported ? (importedProfile ?? r.brief.bodyProfile) : 'cell') });

/** The lab's example region as a brief: its cells, its ports as portals, and one zone. */
function briefFromControls() {
  return regionExample({ type: regionType(), seed: Number($('seed').value), shape: $('region-shape').value === 'rect' ? 'rectangle' : $('region-shape').value,
    width: Number($('region-width').value), height: Number($('region-height').value), tier: Number($('loot-tier').value), northPortal: $('north-port').checked });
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
function buildRegionState(built, found, bodyProfile) {
  // A lone region: its portals lead off the map, so it pairs with nothing and isn't composed.
  const map = { cellSize: built.brief.cellSize, regions: [built], pairs: [] };
  const reachSpec = { ...built.brief, ...(bodyProfile ? { bodyProfile } : {}), blockers: built.elements.flatMap(e => elementShapes(e)) };
  const check = validatePortalReach(reachSpec);
  return {
    result: built,
    traces: found,
    promise: check.errors,
    portalRoutes: check.routes,
    origin: builtMapFrame(map).origin,
    collision: builtMapCollision(map),
  };
}
function applyBuiltState(built, found, bodyProfile, prebuiltState = null) {
  const state = prebuiltState ?? buildRegionState(built, found, bodyProfile);
  ({ result, traces, promise, portalRoutes, origin, collision } = state);
}
function buildBrief(brief) {
  const found = [], built = buildRegion(brief, undefined, trace => found.push(trace));
  applyBuiltState(built, found, imported ? (importedProfile ?? brief.bodyProfile) : 'cell');
}
/** Show a brief from elsewhere. A bad one leaves the current region as it was. */
function showImported(brief, note, profileOverride = null) {
  const before = { result, traces, promise, portalRoutes, origin, collision, imported, importedProfile };
  try {
    imported = brief;
    importedProfile = profileOverride;
    buildBrief(brief);
  } catch (error) {
    ({ result, traces, promise, portalRoutes, origin, collision, imported, importedProfile } = before);
    $('status').textContent = `Import rejected: ${error.message}`; return false;
  }
  author.exit();
  avatar = null; keys.clear(); resetAvatar(); fitView();
  $('download').disabled = false; $('reset').disabled = false;
  $('status').textContent = `${note} Region ${brief.id}, type ${brief.type}, seed ${brief.seed}. Controls generate a new example.`;
  diagnostics(); draw();
  return true;
}
function generate() {
  author.exit();
  imported = null;
  importedProfile = null;
  try {
    buildBrief(briefFromControls());
    keys.clear(); resetAvatar(); fitView(); $('download').disabled = false; $('reset').disabled = false;
    $('status').textContent = `Generated ${regionType()} region from seed ${result.brief.seed}.`;
    diagnostics(); draw();
  } catch (error) { result = collision = avatar = null; traces = []; promise = null; portalRoutes = []; $('buildings').replaceChildren(); $('download').disabled = true; $('reset').disabled = true; $('status').textContent = `Could not generate this region: ${error.message}`; $('diagnostics').replaceChildren(); $('ports').replaceChildren(); draw(); }
}
function diagnostics() {
  const spec = specOf(result), metrics = microMetrics(spec), unit = spec.cellSize;
  const tuning = ` Region type ${spec.type}: ${traces.length ? 'its strategy built from a design.' : 'no building from a design in this region.'}`;
  $('scale-note').textContent = `Diameters: contestant ${2 * metrics.body.contestant / unit} cells; hunter ${2 * metrics.body.hunter / unit} cells. Doorway ${metrics.doorway / unit} cells; squeeze ${metrics.squeeze / unit} cells.${tuning}`;
  const values = [['Cells', result.manifest.cells], ['Structures', result.manifest.structures], ['Obstacles', result.manifest.obstacles], ['Gates', result.manifest.gates], ['Loot', result.manifest.loot]];
  values.push(['Buildings from designs', traces.length], ['Portal promise', promise.length ? 'broken' : 'kept']);
  for (const kind of new Set(result.coreElements.map(site => site.kind))) values.push([title(kind) + ' sites', result.coreElements.filter(site => site.kind === kind).length]);
  $('diagnostics').replaceChildren(...values.flatMap(([name, value]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = name; dd.textContent = value; return [dt, dd]; }));
  const item = (text, className) => { const li = document.createElement('li'); li.textContent = text; if (className) li.className = className; return li; };
  $('ports').replaceChildren(...result.brief.portals.map(p => item(`${p.id}: portal ${p.axis === 'h' ? 'across' : 'down'} from (${p.x}, ${p.y}), ${p.length} cells`)));
  // The portal promise is the one requirement; unmet connections are guidance (17.2.8 M29).
  $('buildings').replaceChildren(...(promise?.length ? promise.map(error => item(`Portal promise broken: ${error}`, 'error')) : []),
    ...author.getWarnings().map(text => item(`Warning: ${text}`, 'warning')),
    ...traces.flatMap(trace => [item(traceSummary(trace)), ...guidanceNotMet(trace).map(text => item(text, 'warning'))]));
}
function project(point) { return { x: offset.x + point.x * scale, y: offset.y + point.y * scale }; }
function worldPoint(point) { return { x: (point.x - offset.x) / scale, y: (point.y - offset.y) / scale }; }
function path(points) { ctx.beginPath(); points.forEach((p, i) => { const q = project(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); }
function draw() {
  const { width, height } = surface;
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  ctx.clearRect(0, 0, width, height); ctx.fillStyle = '#0b1515'; ctx.fillRect(0, 0, width, height);
  if (!result) return;
  const spec = specOf(result), cellSize = spec.cellSize;
  drawn = {};
  const bounds = builtBounds(spec), pad = 44; scale = zoom * Math.min((width - pad * 2) / bounds.w, (height - pad * 2) / bounds.h); offset = { x: (width - bounds.w * scale) / 2 - bounds.x * scale + pan.x, y: (height - bounds.h * scale) / 2 - bounds.y * scale + pan.y };
  ctx.fillStyle = '#263c37'; for (const cell of spec.cells) { const p = project({ x: cell.x * cellSize, y: cell.y * cellSize }); ctx.fillRect(p.x + .5, p.y + .5, cellSize * scale - 1, cellSize * scale - 1); }
  if ($('allocation').checked) drawn.allocation = inWorld(drawAllocation);
  if ($('routes').checked) for (const route of portalRoutes) { ctx.strokeStyle = route.role === 'hunter' ? '#e9ad59' : '#72d8d2'; ctx.lineWidth = Math.max(2, route.radius * scale / 4); ctx.beginPath(); route.points.forEach((p, i) => { const q = project(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.stroke(); }
  for (const element of result.elements) for (const part of element.template.parts) if (part.part === 'obstacle') { const points = outline(transform(part.shape, element.x, element.y)); path(points); ctx.fillStyle = part.kind === 'tree' ? '#567d4e' : '#84918c'; ctx.fill(); ctx.strokeStyle = '#c4d3bd'; ctx.lineWidth = 1; ctx.stroke(); }
  if ($('roofs').checked) {
    drawn.roofCells = 0;
    ctx.fillStyle = '#3d2c3bb8';
    for (const element of result.elements) {
      if (element.template.roofs?.length) for (const roof of element.template.roofs) {
        const unit = roof.cellSize ?? 40;
        for (const cell of roof.cells) {
          const p = project({ x: element.x + (roof.origin?.x ?? 0) + cell.x * unit,
            y: element.y + (roof.origin?.y ?? 0) + cell.y * unit });
          ctx.fillRect(p.x, p.y, unit * scale, unit * scale);
          drawn.roofCells++;
        }
      } else if (element.template.encloses) {
        const p = project({ x: element.x, y: element.y });
        ctx.fillRect(p.x, p.y, element.template.w * scale, element.template.h * scale);
      }
    }
  }
  for (const gate of collision.gates) { const p = project(local(gate)); ctx.fillStyle = gate.open ? '#6abf87' : '#d66955'; ctx.fillRect(p.x - gate.w * scale / 2, p.y - gate.h * scale / 2, gate.w * scale, gate.h * scale); }
  for (const loot of result.loot) { const p = project(loot); ctx.fillStyle = '#f2ca55'; ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#fff1ae'; ctx.lineWidth = 1; ctx.stroke(); }
  for (const site of result.coreElements) { const p = project(site); ctx.strokeStyle = '#a9a2ff'; ctx.lineWidth = 2; ctx.strokeRect(p.x - 7, p.y - 7, 14, 14); ctx.fillStyle = '#ddd9ff'; ctx.font = '12px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(site.kind, p.x, p.y - 11); }
  for (const portal of result.brief.portals) line(gridPoint(portal.x, portal.y, cellSize), gridPoint(portal.x + (portal.axis === 'h' ? portal.length : 0), portal.y + (portal.axis === 'v' ? portal.length : 0), cellSize), '#e9f7c4', 4);
  if ($('spans').checked) drawn.spans = inWorld(drawSpans);
  if ($('openings').checked) drawn.openings = inWorld(drawOpenings);
  if ($('design-graph').checked) drawn.graph = inWorld(drawDesignGraph);
  author.drawOverlay(ctx);
  if (avatar) { const p = project(local(avatar)); ctx.fillStyle = avatar.role === 'gladiator' ? '#ed7770' : '#8ee1e0'; ctx.beginPath(); ctx.arc(p.x, p.y, walkerRadius() * scale, 0, Math.PI * 2); ctx.fill(); }
}
function builtBounds(spec) {
  const xs = spec.cells.map(c => c.x), ys = spec.cells.map(c => c.y), x = Math.min(...xs), y = Math.min(...ys);
  return { x: x * spec.cellSize, y: y * spec.cellSize, w: (Math.max(...xs) + 1 - x) * spec.cellSize, h: (Math.max(...ys) + 1 - y) * spec.cellSize };
}
const gridPoint = (x, y, size) => ({ x: x * size, y: y * size });
function line(a, b, colour, width) { const p = project(a), q = project(b); ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
/** Draw the building traces in world units through the shared drawing (`building/draw.ts`), at the preview's projection. */
function inWorld(drawTraces) { ctx.save(); ctx.transform(scale, 0, 0, scale, offset.x, offset.y); try { return drawTraces(ctx, traces, 1 / scale); } finally { ctx.restore(); } }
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
canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !result) return;
  const point = canvasPoint(event);
  if (event.shiftKey && avatar) {
    const x = (point.x - offset.x) / scale + origin.x, y = (point.y - offset.y) / scale + origin.y;
    if (canOccupy(collision, x, y, walkerRadius())) { avatar.x = x; avatar.y = y; $('status').textContent = 'Walker placed on clear ground.'; draw(); }
    else $('status').textContent = 'The walker does not fit there.';
    return;
  }
  if (author.isActive() && author.onPointerDown(event, point, worldPoint(point))) return;
  drag = { point, pan: { ...pan } }; canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  const point = canvasPoint(event);
  if (drag) { pan = { x: drag.pan.x + point.x - drag.point.x, y: drag.pan.y + point.y - drag.point.y }; draw(); return; }
  if (result && author.isActive()) author.onPointerMove(event, worldPoint(point));
});
canvas.addEventListener('pointerup', () => { drag = null; author.onPointerUp(); });
canvas.addEventListener('lostpointercapture', () => { drag = null; author.onPointerUp(); });
canvas.addEventListener('dblclick', event => { if (result && author.isActive() && author.onDoubleClick()) event.preventDefault(); });
function toggleGate() {
  if (!avatar || !collision) return;
  const status = toggleNearbyGate(collision, avatar, walkerRadius());
  if (status) { $('status').textContent = status; draw(); }
}
walkWithKeys(keys, () => avatar && collision && { map: collision, body: avatar, radius: walkerRadius() }, draw);
addEventListener('keydown', event => {
  if (document.activeElement !== canvas) return;
  if (author.isActive() && author.onKeyDown(event)) { event.preventDefault(); return; }
  if (MOVEMENT_KEYS.includes(event.code)) { keys.add(event.code); event.preventDefault(); }
  if (event.code === 'KeyE' && !event.repeat) toggleGate();
});
addEventListener('keyup', event => keys.delete(event.code));
canvas.addEventListener('blur', () => keys.clear());
addEventListener('blur', () => keys.clear());
document.addEventListener('visibilitychange', () => { if (document.hidden) keys.clear(); });
document.addEventListener('focusin', () => keys.clear());
const author = createAuthorController({
  $,
  getResult: () => result,
  getCellSize: () => specOf(result).cellSize,
  project,
  setStatus: text => { $('status').textContent = text; },
  draw,
  onModeChanged(active) {
    $('generate-panel').hidden = active;
    $('author-panel').hidden = !active;
    $('author-mode').setAttribute('aria-pressed', String(active));
    $('author-mode').textContent = active ? 'Exit author' : 'Author mode';
    $('panel-title').textContent = active ? 'Author' : 'Parameters';
    $('panel-subtitle').textContent = active ? 'Editable reference' : (imported ? 'Imported brief' : 'Example region');
  },
  applyCompiled(compiled, reference, statusText, prebuiltState = null) {
    const profile = reference.bodyProfile ?? reference.brief.bodyProfile ?? 'live';
    applyBuiltState(compiled.result, compiled.traces, profile, prebuiltState);
    if (!avatar || !canOccupy(collision, avatar.x, avatar.y, walkerRadius())) resetAvatar();
    $('download').disabled = false;
    $('reset').disabled = false;
    $('status').textContent = statusText;
    diagnostics();
    draw();
  },
});
$('author-mode').addEventListener('click', () => {
  if (author.isActive()) {
    author.exit();
    if (imported) showImported(imported, 'Returned to imported brief.', importedProfile);
    else generate();
    return;
  }
  if (result) {
    const profile = imported ? (importedProfile ?? result.brief.bodyProfile ?? 'live') : 'cell';
    author.enter(result.brief, null, profile);
  }
});
$('generate').addEventListener('click', generate); $('reset').addEventListener('click', () => { resetAvatar(); draw(); }); $('role').addEventListener('change', () => { if (avatar) { resetAvatar(); draw(); } }); $('roofs').addEventListener('change', draw); $('routes').addEventListener('change', draw);
for (const id of ['design-graph', 'allocation', 'spans', 'openings']) $(id).addEventListener('change', draw);
for (const id of ['builder', 'region-shape', 'region-width', 'region-height', 'seed', 'loot-tier', 'north-port']) $(id).addEventListener('change', generate);
$('download').addEventListener('click', () => {
  const payload = author.getDownloadPayload();
  if (payload) downloadJson(payload.filename, payload.data, 2);
  else downloadJson(`region-${result.brief.type}-${result.brief.seed}.json`, result, 2);
});
window.microLabDebug = () => structuredClone({ mode: author.isActive() ? 'author' : 'generate', authored: author.debugState(), result, imported: imported?.id ?? null, buildings: traces, promise, portalRoutes, drawn, view: { zoom, pan, scale, offset, origin, ...surface }, walkerRadius: avatar ? walkerRadius() : null, avatar: avatar && { x: avatar.x, y: avatar.y, role: avatar.role }, collision: collision && { obstacles: collision.obstacles.length, gates: collision.gates.length } });
$('import').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (isAuthoredReference(data)) {
      const errors = authoredReferenceErrors(data);
      if (errors.length) throw new Error(errors.join(' '));
      const compiled = compileAuthoredReference(data);
      const profile = data.bodyProfile ?? data.brief.bodyProfile ?? 'live';
      const staged = buildRegionState(compiled.result, compiled.traces, profile);
      imported = structuredClone(data.brief);
      importedProfile = profile;
      keys.clear();
      avatar = null;
      fitView();
      author.enter(data.brief, data, profile, compiled, staged);
      event.target.value = '';
      return;
    }
    // A brief, or a region result, which is rebuilt from its brief and compared (20.5).
    if (data.version === 'region-2' || (!data.version && typeof data.type === 'string' && Array.isArray(data.zones))) {
      const difference = showImported(data.version ? data.brief : data, `Loaded ${file.name}.`) && data.version ? firstDifference(result, data) : null;
      if (difference) $('status').textContent += ` Rebuilt from its brief, it differs from the file at ${difference}.`;
      event.target.value = ''; return;
    }
    throw new Error('The file is neither a brief, a region result, nor an authored reference.');
  } catch (error) { $('status').textContent = `Import rejected: ${error.message}`; }
  event.target.value = '';
});
/** A link's brief, from the Map Lab's drill-down (20.5). */
async function openLinked() {
  let brief = null;
  try { brief = await briefFromFragment(location.hash); } catch (error) { $('status').textContent = `Import rejected: the link's brief can't be read (${error.message}).`; return false; }
  return !!brief && showImported(brief, 'Opened from a link.');
}
addEventListener('hashchange', openLinked);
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
if (!await openLinked()) generate();
