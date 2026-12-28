import { installDevLab } from './dev/dev-lab.js';
import { tabElements } from './dev/micro-tabs.js';
import { CHILD_COLOURS, CONTAINER_COLOURS, FEATURES, NAKED_LOOT, OBSTACLE_PART, PART_FILL } from '/map/tools/drawing.ts';
import { chrome } from '/interface/chrome.js';
import { MOVEMENT_KEYS, toggleNearbyGate, walkWithKeys } from './lab-walk.js';
import { downloadJson } from '/interface/download.js';
import { microMetrics } from '/map/micro/metrics.ts';
import { outline, transform } from '/shared/shape.ts';
import { builtMapCollision, builtMapFrame } from '/map/micro/adapter.ts';
import { briefFromFragment } from '/map/micro/brief-link.ts';
import { buildRegion } from '/map/micro/region-types.ts';
import { regionExample, REGION_SHAPES } from '/map/micro/region-examples.ts';
import { portalStands } from '/map/micro/sdk.ts';
import { planBlock } from '/map/micro/strategies/block.ts';
import { modalOpen } from '/interface/modal.js';

const $ = tabElements(), canvas = $('preview'), ctx = canvas.getContext('2d');
const workspace = document.querySelector('main');
const stages = workspace.querySelectorAll('[data-stage]');
let result, collision, walker = null, stage = 'walk', selectedId, scale = 1, offset = { x: 0, y: 0 };
/** The block shown: its brief and what it built, from a link (20.5) or the example controls. */
let shown = null, linked = false;
/** The example block's size, in cells: room for several lots and the alleys between them, and too shallow for a city block. */
const EXAMPLE = { width: 36, height: 23 };
let viewWidth = 960, viewHeight = 620;
const keys = new Set(), colors = CHILD_COLOURS;
$('shape').replaceChildren(...REGION_SHAPES.map(shape => new Option(shape.name, shape.id, false, shape.id === 'neck')));
canvas.tabIndex = 0; canvas.addEventListener('pointerdown', () => { if (stage === 'walk') canvas.focus(); });
const assignment = id => result?.assignments.find(item => item.pieceId === id), region = id => result?.regions.find(item => item.spec.id === id);
const local = point => ({ x: point.x - collision.origin.x, y: point.y - collision.origin.y });
const radius = () => microMetrics(result.regions[0].spec).body[$('role').value === 'gladiator' ? 'hunter' : 'contestant'];
function clearKeys() { keys.clear(); }
function clearDisplay() { $('piece').replaceChildren(); $('inspector').replaceChildren(); $('counts').replaceChildren(); $('reset').disabled = true; $('download').disabled = true; }
function resetWalker() { if (!result || stage !== 'walk') return; const anchor = result.anchors.find(a => a.pieceId === selectedId) || result.anchors[0]; walker = { role: $('role').value, x: collision.origin.x + anchor.point.x, y: collision.origin.y + anchor.point.y }; }
function currentPiece() { if (!walker || !result) return null; const p = local(walker), size = result.plan.context.cellSize, x = Math.floor(p.x / size), y = Math.floor(p.y / size); return result.regions.find(r => r.spec.cells.some(c => c.x === x && c.y === y))?.spec.id || null; }
function populate() { $('piece').replaceChildren(...result.assignments.map(a => { const o = document.createElement('option'); o.value = a.pieceId; o.textContent = `${a.pieceId} — ${a.generator} / ${a.builder}`; return o; })); $('piece').value = selectedId; $('reset').disabled = stage !== 'walk'; $('download').disabled = false; inspect(); }
function rows(target, values) { $(target).replaceChildren(...values.flatMap(([k, v]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = v; return [dt, dd]; })); }
function inspect() { if (!result) return; const r = region(selectedId), a = assignment(selectedId); rows('inspector', [['Role', a.role], ['Generator', a.generator], ['Builder', a.builder], ['Owned cells', r.spec.cells.length], ['Structures', r.manifest.structures], ['Roof geometry', r.elements.filter(e => e.template.encloses).length], ['Walls / cover', r.manifest.obstacles], ['Loot', r.loot.length], ['Anchor', result.anchors.some(x => x.pieceId === selectedId) ? 'available' : 'none']]); rows('counts', [['Child regions', result.regions.length], ['Physical portals', result.portals.length], ['Gates', collision.map.gates.length], ['Routes', result.routes.length], ['Active piece', currentPiece() || 'none']]); }
function regenerate(reason) { clearKeys(); linked = false; try { const brief = regionExample({ type: 'block', seed: Number($('seed').value), shape: $('shape').value, ...EXAMPLE }); show(brief); selectedId = result.assignments[0].pieceId; walker = null; if (stage === 'walk') resetWalker(); populate(); $('status').textContent = `${reason}: a block of ${result.regions.length - 1} lots and their alleys.`; draw(); } catch (error) { shown = result = collision = walker = null; clearDisplay(); $('status').textContent = `Could not build this example: ${error.message}`; draw(); } }
function project(p) { return { x: offset.x + p.x * scale, y: offset.y + p.y * scale }; }
function path(points) { ctx.beginPath(); points.forEach((p, i) => { const q = project(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); }
function setupView() { const cells = stage === 'region' ? result.plan.context.cells : result.regions.flatMap(r => r.spec.cells), size = result.plan.context.cellSize, xs = cells.map(c => c.x), ys = cells.map(c => c.y), minX = Math.min(...xs) * size, minY = Math.min(...ys) * size, w = (Math.max(...xs) + 1) * size - minX, h = (Math.max(...ys) + 1) * size - minY, pad = 38; scale = Math.min((viewWidth - pad * 2) / w, (viewHeight - pad * 2) / h); offset = { x: (viewWidth - w * scale) / 2 - minX * scale, y: (viewHeight - h * scale) / 2 - minY * scale }; }
function fillCells(cells, color, alpha = 1, borders = false, label = '') { const size = result.plan.context.cellSize; ctx.globalAlpha = alpha; ctx.fillStyle = color; for (const c of cells) { const p = project({ x: c.x * size, y: c.y * size }); ctx.fillRect(p.x + 1, p.y + 1, size * scale - 2, size * scale - 2); if (borders) { ctx.strokeStyle = FEATURES['owned-edge'].color; ctx.lineWidth = 1; ctx.strokeRect(p.x, p.y, size * scale, size * scale); } } ctx.globalAlpha = 1; if (label) { const x = cells.reduce((n, c) => n + c.x * size + size / 2, 0) / cells.length, y = cells.reduce((n, c) => n + c.y * size + size / 2, 0) / cells.length, p = project({ x, y }); ctx.fillStyle = chrome('text'); ctx.font = `${Math.max(11, 15 * scale)}px ${chrome('font')}`; ctx.textAlign = 'center'; ctx.fillText(label, p.x, p.y); } }
// The outline marks ownership itself. It keeps walls on a child perimeter distinct from the cell gutters.
function drawChildBoundary(cells, color) { const size = result.plan.context.cellSize, owned = new Set(cells.map(c => `${c.x},${c.y}`)); ctx.beginPath(); for (const c of cells) { const x = c.x * size, y = c.y * size; for (const [dx, dy, a, b] of [[0,-1,{ x, y },{ x: x + size, y }],[1,0,{ x: x + size, y },{ x: x + size, y: y + size }],[0,1,{ x: x + size, y: y + size },{ x, y: y + size }],[-1,0,{ x, y: y + size },{ x, y }]]) if (!owned.has(`${c.x + dx},${c.y + dy}`)) { const start = project(a), end = project(b); ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y); } } ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke(); }
function drawPhysical(showWalker) { if ($('routes').checked) for (const route of result.routes) { ctx.strokeStyle = route.role === 'hunter' ? FEATURES['hunter-route'].color : FEATURES.route.color; ctx.lineWidth = Math.max(2, route.radius * scale * .15); ctx.beginPath(); route.points.forEach((p, i) => { const q = project(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.stroke(); } for (const r of result.regions) for (const e of r.elements) { if ($('roofs').checked && e.template.encloses) { const p = project({ x: e.x, y: e.y }); ctx.fillStyle = PART_FILL.roofs + '99'; ctx.fillRect(p.x, p.y, e.template.w * scale, e.template.h * scale); } for (const part of e.template.parts) if (part.part === 'obstacle') { path(outline(transform(part.shape, e.x, e.y))); ctx.fillStyle = PART_FILL[OBSTACLE_PART[part.kind]]; ctx.fill(); ctx.strokeStyle = chrome('text'); ctx.lineWidth = 1; ctx.stroke(); } } for (const r of result.regions) for (const l of r.loot) { const p = project(l); ctx.fillStyle = CONTAINER_COLOURS[l.kind] ?? NAKED_LOOT; ctx.beginPath(); ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2); ctx.fill(); } for (const portal of result.portals) { const p = project(portal.centre); ctx.fillStyle = FEATURES.portal.color; ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2); ctx.fill(); } for (const g of collision.map.gates) { const p = project(local(g)); ctx.fillStyle = g.open ? FEATURES['open-door'].color : PART_FILL.doors; ctx.fillRect(p.x - g.w * scale / 2, p.y - g.h * scale / 2, g.w * scale, g.h * scale); } if (showWalker && walker) { const p = project(local(walker)); ctx.fillStyle = walker.role === 'gladiator' ? FEATURES['hunter-walker'].color : FEATURES.walker.color; ctx.beginPath(); ctx.arc(p.x, p.y, radius() * scale, 0, Math.PI * 2); ctx.fill(); } }
function draw() { ctx.clearRect(0, 0, viewWidth, viewHeight); ctx.fillStyle = chrome('bg'); ctx.fillRect(0, 0, viewWidth, viewHeight); if (!result) return; setupView(); if (stage === 'region') fillCells(result.plan.context.cells, FEATURES.owned.color, .92, true, 'original owned region'); else { for (const [i, r] of result.regions.entries()) fillCells(r.spec.cells, colors[i % colors.length], stage === 'decomposition' ? .92 : .42, stage === 'decomposition', stage === 'decomposition' ? r.spec.id : ''); if (stage === 'generated') drawPhysical(false); if (stage === 'walk') drawPhysical(true); if (stage !== 'decomposition') for (const [i, r] of result.regions.entries()) drawChildBoundary(r.spec.cells, colors[i % colors.length]); } inspect(); }
function setStage(next) { stage = next; clearKeys(); if (stage === 'walk') { resetWalker(); canvas.focus(); } else walker = null; $('reset').disabled = !result || stage !== 'walk'; stages.forEach(b => { b.classList.toggle('active', b.dataset.stage === stage); b.setAttribute('aria-pressed', String(b.dataset.stage === stage)); }); draw(); }
function toggleGate() { if (!walker || stage !== 'walk') return; const status = toggleNearbyGate(collision.map, walker, radius()); if (status) { $('status').textContent = status; draw(); } }
function editing(t) { return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|SELECT|BUTTON)$/.test(t.tagName)); }
addEventListener('keydown', event => {
  if (!canvas.isConnected || editing(event.target) || modalOpen() || stage !== 'walk') return;
  if (MOVEMENT_KEYS.includes(event.code)) { keys.add(event.code); event.preventDefault(); }
  if (event.code === 'KeyE' && !event.repeat) toggleGate();
});
addEventListener('keyup', event => keys.delete(event.code));
addEventListener('blur', clearKeys);
workspace.addEventListener('labhide', clearKeys);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearKeys(); });
document.addEventListener('focusin', event => { if (event.target !== canvas) clearKeys(); });
walkWithKeys(keys, () => canvas.isConnected && walker && stage === 'walk' && { map: collision.map, body: walker, radius: radius() }, draw);
$('shape').addEventListener('change', () => regenerate('Changed shape')); $('seed').addEventListener('change', () => regenerate('Changed seed')); $('new-seed').addEventListener('click', () => { $('seed').value = String(Math.floor(Math.random() * 900000) + 100000); regenerate('Created new seed'); }); $('role').addEventListener('change', () => { clearKeys(); if (stage === 'walk') { resetWalker(); draw(); } }); $('routes').addEventListener('change', draw); $('roofs').addEventListener('change', draw); $('piece').addEventListener('change', () => { selectedId = $('piece').value; if (stage === 'walk') resetWalker(); draw(); }); $('reset').addEventListener('click', () => { clearKeys(); resetWalker(); draw(); }); stages.forEach(button => button.addEventListener('click', () => setStage(button.dataset.stage))); $('download').addEventListener('click', () => { if (shown) downloadJson(`region-${shown.brief.type}-${shown.brief.seed}.json`, shown.built, 2); });
window.generationDemoDebug = () => structuredClone({ result, shown: shown && { id: shown.brief.id, type: shown.brief.type, built: shown.built }, linked, walker: walker && { ...walker, local: local(walker) }, currentPiece: currentPiece(), selectedId, stage, view: { width: viewWidth, height: viewHeight, scale, offset } });

/**
 * A `block` brief, shown in stages: the region, its lots and alleys
 * (`planBlock`), the geometry `buildRegion` made for the whole block, and a walk through it.
 * Each child's elements are the result's under its label prefix, so the demo shows the
 * block's own result, not one built child by child. City blocks (20.3.5) don't split into lots, so they show as one piece.
 */
function blockView(brief) {
  const built = buildRegion(brief), size = brief.cellSize, plan = planBlock(brief);
  const split = built.elements.some(e => plan.lots.some(lot => e.label.startsWith(`${lot.id}/`))), whole = split || !built.elements.length ? 'alleys' : 'city';
  const children = split ? [...plan.lots, plan.alleys] : [{ ...brief, id: `${brief.id}/${whole}`, type: whole === 'city' ? 'block' : 'open' }];
  // The view uses short names, while element labels start with each full child ID.
  const name = child => child.id.slice(brief.id.length + 1), owner = new Map();
  for (const child of children) for (const c of child.cells) owner.set(`${c.x},${c.y}`, name(child));
  const frame = builtMapFrame({ cellSize: size, regions: [built], pairs: [] });
  const regions = children.map(child => {
    const elements = split ? built.elements.filter(e => e.label.startsWith(`${child.id}/`)) : built.elements;
    return { spec: { id: name(child), cells: child.cells, cellSize: size, seed: child.seed, bodyProfile: brief.bodyProfile },
      elements, loot: built.loot.filter(l => owner.get(`${Math.floor(l.x / size)},${Math.floor(l.y / size)}`) === name(child)),
      manifest: { structures: elements.filter(e => e.template.encloses).length, obstacles: elements.reduce((n, e) => n + e.template.parts.filter(p => p.part === 'obstacle').length, 0) } };
  });
  const centre = p => ({ x: (p.x + (p.axis === 'h' ? p.length / 2 : 0)) * size, y: (p.y + (p.axis === 'v' ? p.length / 2 : 0)) * size });
  const portals = [...new Map(children.flatMap(child => child.portals).map(p => [`${p.axis}:${p.x},${p.y}`, { id: p.id, centre: centre(p) }])).values()];
  const anchors = children.flatMap(child => { const point = portalStands({ ...child, bodyProfile: brief.bodyProfile }).find(stand => stand.points.length)?.points[0]; return point ? [{ pieceId: name(child), point }] : []; });
  return {
    built, collision: { map: builtMapCollision({ cellSize: size, regions: [built], pairs: [] }), origin: frame.origin },
    result: { version: 'block-view', seed: brief.seed, plan: { context: { id: brief.id, cells: brief.cells, cellSize: size } }, regions, portals, anchors, routes: [],
      assignments: children.map(child => ({ pieceId: name(child), role: !split ? whole : child === plan.alleys ? 'alleys' : 'lot', generator: 'block', builder: child.type })) },
  };
}
/** Show a block brief: its stages, what it built and a walk through it. */
function show(brief) {
  const view = blockView(brief);
  shown = { brief, built: view.built }; result = view.result; collision = view.collision;
}
/** A link's brief, from the Map Lab's drill-down (20.5). The demo applies to a region that decomposes, a `block`. */
async function openLinked() {
  let brief;
  try { brief = await briefFromFragment(location.hash); } catch (error) { $('status').textContent = `The link's brief can't be read (${error.message}).`; return false; }
  if (!brief) return false;
  if (brief.type !== 'block') { $('status').textContent = `Region ${brief.id} is a ${brief.type}, which doesn't decompose; the demo shows a block's. Open it in the micro lab instead.`; return false; }
  clearKeys();
  try { show(brief); linked = true; } catch (error) { $('status').textContent = `Could not build the linked block: ${error.message}`; return false; }
  selectedId = result.assignments[0].pieceId; walker = null; if (stage === 'walk') resetWalker(); populate();
  $('status').textContent = `Block ${brief.id}, seed ${brief.seed}, from a link: ${result.assignments[0].role === 'city' ? 'city blocks, which don\'t split into lots' : `${result.regions.length - 1} lots and their alleys`}. Example controls make a new example.`;
  draw(); return true;
}
/** The link's block, or the example, keeping the reason a link's brief wasn't shown. */
async function openLinkedOrExample() {
  if (await openLinked()) return;
  const note = $('status').textContent; regenerate('Built the example'); if (location.hash) $('status').textContent = note;
}
addEventListener('hashchange', event => {
  if (!canvas.isConnected || new URL(event.oldURL).pathname !== location.pathname) return;
  if (!location.hash.startsWith('#state=')) void openLinkedOrExample();
});
installDevLab({
  tool: 'generation',
  start: openLinkedOrExample,
  getState: () => ({
    tool: 'generation', version: 1, brief: shown.brief, stage, selectedId, linked,
    example: { seed: $('seed').value, shape: $('shape').value },
    role: $('role').value, roofs: $('roofs').checked, routes: $('routes').checked,
    walker: walker && local(walker), gates: collision.map.gates.map(gate => gate.open),
  }),
  setState(state) {
    if (state.brief?.type !== 'block') throw new Error('Generation Trace needs a block brief');
    const stageName = state.stage ?? 'walk';
    if (![...stages].some(item => item.dataset.stage === stageName)) throw new Error('Unknown stage');
    if (!['contestant', 'gladiator'].includes(state.role ?? 'contestant')) throw new Error('Unknown walker role');
    if (state.walker && ![state.walker.x, state.walker.y].every(Number.isFinite)) throw new Error('Invalid walker position');
    show(state.brief);
    linked = state.linked ?? true;
    selectedId = result.assignments.find(item => item.pieceId === state.selectedId)?.pieceId ?? result.assignments[0].pieceId;
    $('role').value = state.role ?? 'contestant';
    $('seed').value = String(state.example?.seed ?? state.brief.seed);
    if (state.example?.shape && [...$('shape').options].some(option => option.value === state.example.shape)) $('shape').value = state.example.shape;
    for (const id of ['routes', 'roofs']) if (typeof state[id] === 'boolean') $(id).checked = state[id];
    collision.map.gates.forEach((gate, i) => {
      if (typeof state.gates?.[i] === 'boolean') gate.open = state.gates[i];
    });
    populate();
    setStage(stageName);
    if (walker && state.walker) {
      walker.x = state.walker.x + collision.origin.x;
      walker.y = state.walker.y + collision.origin.y;
    }
    $('status').textContent = `Opened block ${state.brief.id} from seed ${state.brief.seed}.`;
    draw();
  },
  describe: () => ({ stage, selectedId, assignments: result.assignments, portals: result.portals.length, active: currentPiece() }),
  capture: () => canvas.toDataURL(),
  report: message => { $('status').textContent = message; },
});

// Match the flexible preview surface in CSS pixels, keeping drawing crisp at display density.
function resizePreview() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  viewWidth = rect.width; viewHeight = rect.height;
  const density = window.devicePixelRatio || 1;
  canvas.width = Math.round(viewWidth * density); canvas.height = Math.round(viewHeight * density);
  ctx.setTransform(density, 0, 0, density, 0, 0); draw();
}
new ResizeObserver(resizePreview).observe(canvas.parentElement);
addEventListener('resize', resizePreview);
canvas.addEventListener('click', event => {
  if (!result || stage === 'region') return;
  const rect = canvas.getBoundingClientRect(), size = result.plan.context.cellSize;
  const x = Math.floor(((event.clientX - rect.left) * viewWidth / rect.width - offset.x) / scale / size);
  const y = Math.floor(((event.clientY - rect.top) * viewHeight / rect.height - offset.y) / scale / size);
  const child = result.regions.find(r => r.spec.cells.some(c => c.x === x && c.y === y));
  if (child) { selectedId = child.spec.id; $('piece').value = selectedId; draw(); }
});
