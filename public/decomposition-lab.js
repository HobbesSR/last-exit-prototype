import { FEATURES, PIECE_COLOURS as palette } from '/map/tools/drawing.ts';
import { chrome } from '/interface/chrome.js';
import { installDevLab } from '/dev/dev-lab.js';
import { tabElements } from '/dev/micro-tabs.js';
import { readDecompositionState, decomposeRegion } from '/map/tools/authoring.ts';
import { updateTreeExplorer, getTreeState, setTreeState, describeTree } from '/decomposition-tree-panel.js';
import { downloadJson } from '/interface/download.js';
import { decompositionExample } from '/map/micro/decomposition/example.ts';
import { analyzeRegion } from '/map/micro/decomposition/analysis.ts';

const $ = tabElements();
let input, plan, analysis, selectedId, selectedCandidateId, view = 'selected', mode = 'tree', updateTimer;
let layout = { originX: 0, originY: 0, scale: 1, bounds: null };
const key = cell => `${cell.x},${cell.y}`;
const cellSet = cells => new Set((cells || []).map(key));
const numeric = id => Number($(id).value);
const options = () => ({ beamWidth: numeric('beam-width'), residualComponentPenalty: numeric('residual-penalty'), piecePenalty: numeric('piece-penalty') });
const presets = {
  balanced: { beamWidth: 8, residualComponentPenalty: 10, piecePenalty: 3, help: 'Three useful pieces, no leftover ground.' },
  fewer: { beamWidth: 8, residualComponentPenalty: 10, piecePenalty: 200, help: 'A high per-piece cost favors one broad, generic allocation on the neck example.' },
  islands: { beamWidth: 8, residualComponentPenalty: 100, piecePenalty: 3, help: 'A high leftover-island cost favors plans with fewer disconnected residual areas.' },
};
function sizePreview(surface) {
  const canvas = surface.querySelector('canvas');
  const bounds = surface.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const style = getComputedStyle(surface);
  const width = bounds.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const height = bounds.height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const scale = Math.min(width / canvas.width, height / canvas.height);
  canvas.style.width = Math.max(1, canvas.width * scale) + 'px';
  canvas.style.height = Math.max(1, canvas.height * scale) + 'px';
}
const previewObserver = new ResizeObserver(entries => {
  for (const entry of entries) sizePreview(entry.target);
});
document.querySelectorAll('.preview-surface').forEach(surface => previewObserver.observe(surface));
function setMode(nextMode) {
  mode = nextMode;
  for (const name of ['tree', 'flat']) {
    $('mode-' + name).setAttribute('aria-pressed', String(name === mode));
    for (const suffix of ['settings', 'preview-panel', 'inspector']) {
      $(name + '-' + suffix).hidden = name !== mode;
    }
  }
  sizePreview($(mode + '-preview-panel').querySelector('.preview-surface'));
}
$('mode-tree').addEventListener('click', () => setMode('tree'));
$('mode-flat').addEventListener('click', () => setMode('flat'));
function syncOutputs() { for (const id of ['beam-width','residual-penalty','piece-penalty']) $(`${id}-value`).textContent = $(id).value; }
function setPreset(name) { const preset = presets[name]; if (!preset) return; $('beam-width').value = preset.beamWidth; $('residual-penalty').value = preset.residualComponentPenalty; $('piece-penalty').value = preset.piecePenalty; $('preset-help').textContent = preset.help; syncOutputs(); }
function policyKey(candidate) { return JSON.stringify((candidate?.pieces || []).map(piece => [piece.generator, piece.role, piece.cells.map(key).sort()])); }
function residualCells(candidate) { return (candidate?.residuals || []).filter(item => item.role === 'residual').reduce((sum, item) => sum + item.cells.length, 0); }
function updateStatus(previous) { if (!previous) { $('status').textContent = `Balanced allocation: ${plan.pieces.length} pieces, ${residualCells(plan)} residual cells. The search is bounded; it does not claim the best possible allocation.`; return; } const same = policyKey(previous) === policyKey(plan); const scoreChanged = Number(previous.score) !== Number(plan.score); const allocation = same ? 'The allocation is the same winner' : `Allocation changed from ${previous.pieces.length} to ${plan.pieces.length} pieces`; const score = scoreChanged ? `score ${Number(previous.score).toFixed(2)} → ${Number(plan.score).toFixed(2)}` : `score remains ${Number(plan.score).toFixed(2)}`; $('status').textContent = `${allocation}; ${score}; residual cells ${residualCells(previous)} → ${residualCells(plan)}. ${same ? 'A stable winner can make technical search changes invisible in the map.' : ''}`; }
function scheduleGenerate() { clearTimeout(updateTimer); updateTimer = setTimeout(() => { updateTimer = undefined; generate(); }, 120); }
function bounds(cells) { const all = cells || []; return !all.length ? { minX: 0, minY: 0, maxX: 1, maxY: 1 } : { minX: Math.min(...all.map(c => c.x)), minY: Math.min(...all.map(c => c.y)), maxX: Math.max(...all.map(c => c.x)) + 1, maxY: Math.max(...all.map(c => c.y)) + 1 }; }
function canvasPoint(c) { return { x: layout.originX + (c.x - layout.bounds.minX) * layout.scale, y: layout.originY + (c.y - layout.bounds.minY) * layout.scale }; }
function rect(c, inset = 0) { const p = canvasPoint(c), n = layout.scale; return [p.x + inset, p.y + inset, n - inset * 2, n - inset * 2]; }
function text(value) { return String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'); }
function describeScores(scores) { return Object.entries(scores || {}).map(([name, value]) => `<span>${text(name)}</span><span>${Number(value).toFixed(2)}</span>`).join(''); }
function selectedPiece() { return plan?.pieces?.find(piece => piece.id === selectedId); }
function selectedDiagnostic() { return plan?.diagnostics?.find(item => item.candidate === selectedId && item.status === 'selected'); }
function selectedCandidate() { return plan?.candidates?.find(candidate => candidate.id === selectedCandidateId); }
function renderPieceControl() { const select = $('piece-list'), pieces = plan?.pieces || []; select.disabled = !pieces.length; select.innerHTML = pieces.map(piece => `<option value="${text(piece.id)}">${text(piece.generator)} — ${piece.cells.length} cells</option>`).join(''); if (!pieces.some(piece => piece.id === selectedId)) selectedId = pieces[0]?.id; if (selectedId) select.value = selectedId; }
function renderCandidateControl() { const control = $('candidate-control'), select = $('candidate'), candidates = plan?.candidates || []; control.hidden = view !== 'candidates'; select.disabled = !candidates.length; select.innerHTML = candidates.map(candidate => `<option value="${text(candidate.id)}">${text(candidate.id)} (${candidate.cells.length} cells, ${candidate.role})</option>`).join(''); if (!candidates.some(candidate => candidate.id === selectedCandidateId)) selectedCandidateId = candidates[0]?.id; if (selectedCandidateId) select.value = selectedCandidateId; }
function renderInspector() {
  if (view === 'candidates') { const candidate = selectedCandidate(); if (!candidate) { $('piece-inspector').innerHTML = '<span class="hint">Choose a candidate footprint.</span>'; return; } const diagnostics = (plan.diagnostics || []).filter(item => item.candidate === candidate.id); const detail = diagnostics.length ? diagnostics.map(item => `${item.status}${item.generator ? ` / ${item.generator}` : ''}${item.reasons?.length ? `: ${item.reasons.join('; ')}` : ''}`).map(text).join('<br>') : 'No generator diagnostics recorded.'; $('piece-inspector').innerHTML = `<strong>${text(candidate.id)}</strong><br>Role: ${text(candidate.role)}<br>Cells: ${candidate.cells.length}${candidate.cutId ? `<br>Neck cut: ${text(candidate.cutId)}` : ''}${candidate.rationale ? `<p>${text(candidate.rationale)}</p>` : ''}<p>${detail}</p>`; return; }
  const piece = selectedPiece(), diagnostic = selectedDiagnostic(); if (!piece) { $('piece-inspector').innerHTML = '<span class="hint">Click a colored piece in the canvas.</span>'; return; } const reasons = diagnostic?.reasons?.length ? `<p>${diagnostic.reasons.map(text).join('; ')}</p>` : ''; $('piece-inspector').innerHTML = `<strong>${text(piece.id)}</strong><br>Role: ${text(piece.role)}<br>Generator: ${text(piece.generator)}<br>Cells: ${piece.cells.length}<br>${piece.rationale ? `<p>${text(piece.rationale)}</p>` : ''}${reasons}<div class="score">${describeScores(piece.scores)}</div>`;
}
function renderSummary() { const components = plan?.scoreComponents || {}; const rows = [['strategy', plan?.strategy], ['score', Number(plan?.score || 0).toFixed(2)], ['pieces', plan?.pieces?.length || 0], ['residual cells', residualCells(plan)], ['beam expanded', plan?.search?.expanded], ['candidates considered', plan?.search?.considered], ['search truncated', plan?.search?.truncated || 0], ...Object.entries(components).map(([name, value]) => [`score: ${name}`, Number(value).toFixed(2)])]; $('summary').innerHTML = rows.map(([name,value]) => `<dt>${text(name)}</dt><dd>${text(value)}</dd>`).join(''); }
function renderLists() { const selected = (plan.diagnostics || []).filter(item => item.status === 'selected'), rest = (plan.diagnostics || []).filter(item => item.status !== 'selected'), entries = [...selected, ...rest]; const score = item => Object.entries(item.scores || {}).map(([name, value]) => `${name} ${Number(value).toFixed(2)}`).join(', '); const line = item => `<li><b>${text(item.status)}</b> ${text(item.candidate)}${item.generator ? ` / ${text(item.generator)}` : ''}${item.reasons?.length ? `: ${item.reasons.map(text).join('; ')}` : ''}${score(item) ? `<br><span class="hint">Score: ${text(score(item))}</span>` : ''}</li>`; $('diagnostics').innerHTML = entries.slice(0, 28).map(line).join('') || '<li>No diagnostic records.</li>'; if (entries.length > 28) $('diagnostics').innerHTML += `<details><summary>${entries.length - 28} more diagnostics</summary><ul>${entries.slice(28).map(line).join('')}</ul></details>`; $('interfaces').innerHTML = (plan.interfaces || []).map(boundary => { const count = boundary.portalCandidates?.length || 0; return `<li><b>${text(boundary.a)} &harr; ${text(boundary.b)}</b>: ${boundary.length} cells; longest run ${boundary.longestRun}; ${count} portal ${count === 1 ? 'opportunity' : 'opportunities'}</li>`; }).join('') || '<li>No selected shared boundaries.</li>'; }
function drawCell(ctx, c, color, inset = 1) { const r = rect(c, Math.min(inset, layout.scale * .3)); ctx.fillStyle = color; ctx.fillRect(...r); }
function drawGrid(ctx) { const b = layout.bounds, n = layout.scale; ctx.strokeStyle = chrome('line'); ctx.lineWidth = 1; for (let x = b.minX; x <= b.maxX; x++) { const p = canvasPoint({x,y:b.minY}); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y + (b.maxY-b.minY)*n); ctx.stroke(); } for (let y = b.minY; y <= b.maxY; y++) { const p = canvasPoint({x:b.minX,y}); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + (b.maxX-b.minX)*n, p.y); ctx.stroke(); } }
function strokeRun(ctx, run) { const p = canvasPoint({ x: run.x, y: run.y }); ctx.beginPath(); ctx.moveTo(p.x, p.y); if (run.axis === 'h') ctx.lineTo(p.x + run.length * layout.scale, p.y); else ctx.lineTo(p.x, p.y + run.length * layout.scale); ctx.stroke(); return p; }
function drawInterfaces(ctx) { ctx.strokeStyle = FEATURES.interface.color; ctx.lineWidth = Math.max(2, layout.scale * .1); ctx.lineCap = 'round'; for (const item of plan.interfaces || []) for (const run of item.runs || []) strokeRun(ctx, run); ctx.save(); const dash = Math.max(3, layout.scale * .18); ctx.setLineDash([dash, Math.max(3, layout.scale * .12)]); ctx.strokeStyle = FEATURES.opportunity.color; ctx.lineWidth = Math.max(2, layout.scale * .07); for (const item of plan.interfaces || []) for (const run of item.portalCandidates || []) { const p = canvasPoint({ x: run.x, y: run.y }); strokeRun(ctx, run); ctx.setLineDash([]); ctx.fillStyle = FEATURES.opportunity.color; ctx.font = `11px ${chrome('font')}`; ctx.fillText('opportunity', p.x + 4, p.y - 4); ctx.setLineDash([dash, Math.max(3, layout.scale * .12)]); } ctx.restore(); }
function draw() {
  const canvas = $('preview'), ctx = canvas.getContext('2d'); ctx.clearRect(0,0,canvas.width,canvas.height); ctx.fillStyle=chrome('bg');ctx.fillRect(0,0,canvas.width,canvas.height); if (!input || !plan) return;
  const b = bounds(input.cells), pad = 44, availW = canvas.width-pad*2, availH=canvas.height-pad*2; layout.bounds=b; layout.scale=Math.max(1,Math.floor(Math.min(availW/(b.maxX-b.minX),availH/(b.maxY-b.minY)))); layout.originX=(canvas.width-(b.maxX-b.minX)*layout.scale)/2;layout.originY=(canvas.height-(b.maxY-b.minY)*layout.scale)/2;
  const owned = cellSet(input.cells); for (const cell of input.cells) drawCell(ctx,cell,FEATURES.hole.color,0); const reserved=cellSet(input.reserved), forbidden=cellSet(input.forbidden);
  if (view === 'depth') { analysis ||= analyzeRegion(input.cells); const depths = analysis.depth || [], byCell = new Map(depths.map(item => [key(item.cell),item.distance])), max=Math.max(1,...depths.map(item=>item.distance)); for (const cell of input.cells) { const d=byCell.get(key(cell)) || 0; drawCell(ctx,cell,`hsl(${178 + d * 5} 48% ${20+d/max*34}%)`); } } else if (view === 'candidates') { const candidate = selectedCandidate(); if (candidate) for (const cell of candidate.cells || []) if (owned.has(key(cell))) drawCell(ctx,cell,palette[0],2); } else if (view === 'cuts') { for (const [index,cut] of (plan.cuts || []).entries()) for (const cell of cut.cells || []) drawCell(ctx,cell,palette[index%palette.length],3); } else { for (const [index,piece] of plan.pieces.entries()) for (const cell of piece.cells || []) drawCell(ctx,cell,palette[index%palette.length], selectedId === piece.id ? 1 : 3); for (const residual of plan.residuals || []) for (const cell of residual.cells || []) drawCell(ctx,cell,residual.role === 'reserved' ? FEATURES.reserved.color : residual.role === 'forbidden' ? FEATURES.forbidden.color : FEATURES.residual.color,3); }
  for (const cell of input.cells) { if (reserved.has(key(cell))) drawCell(ctx,cell,FEATURES.reserved.color,Math.max(4,layout.scale*.3)); if (forbidden.has(key(cell))) drawCell(ctx,cell,FEATURES.forbidden.color,Math.max(4,layout.scale*.3)); } drawGrid(ctx); if (view === 'selected') drawInterfaces(ctx); ctx.fillStyle=chrome('text-muted');ctx.font=`12px ${chrome('font')}`;ctx.fillText(`Owned cells: ${input.cells.length} - click a selected piece for its allocation details`,14,22);
}
function generate(nextInput = input || decompositionExample($('shape').value)) { const previous = plan; try { const nextContext = structuredClone(nextInput), nextPlan = decomposeRegion({ tool: 'decomposition', version: 1, input: nextContext, options: options(), mode: 'flat' }); input = nextContext; analysis = undefined; plan = nextPlan; selectedId = plan.pieces?.[0]?.id; selectedCandidateId = plan.candidates?.[0]?.id; $('download').disabled=false; renderPieceControl(); renderCandidateControl(); renderSummary(); renderLists(); renderInspector(); draw(); updateStatus(previous); updateTreeExplorer(input); return true; } catch (error) { $('status').textContent=`Could not create proposal; the previous context remains active: ${error.message}`; return false; } }
$('generate').addEventListener('click', () => { clearTimeout(updateTimer); updateTimer = undefined; generate(); });
$('reset').addEventListener('click', () => { $('shape').value = 'neck'; $('preset').value = 'balanced'; setPreset('balanced'); generate(decompositionExample('neck')); });
$('shape').addEventListener('change', () => generate(decompositionExample($('shape').value)));
$('preset').addEventListener('change', event => { const name = event.target.value; if (name === 'custom') { $('preset-help').textContent = 'Your slider values are applied after a short pause.'; return; } setPreset(name); generate(); });
for (const id of ['beam-width','residual-penalty','piece-penalty']) $(id).addEventListener('input', () => { syncOutputs(); $('preset').value = 'custom'; $('preset-help').textContent = 'Your slider values are applied after a short pause.'; scheduleGenerate(); });
$('view').addEventListener('change', event => { view=event.target.value; $('view-help').textContent = ({ selected: 'Colored cells show the winning allocation.', depth: 'Brighter cells are farther from the boundary; this is a grid measurement.', candidates: 'One proposed footprint at a time, with its rationale and scores.', cuts: 'Possible narrow separators; they do not delete cells or create doors.' })[view]; renderCandidateControl();renderInspector();draw(); });
$('candidate').addEventListener('change', event => { selectedCandidateId = event.target.value; renderInspector(); draw(); });
$('piece-list').addEventListener('change', event => { selectedId = event.target.value; renderInspector(); draw(); });
$('preview').addEventListener('click', event => { if (view !== 'selected' || !plan) return; const box=$('preview').getBoundingClientRect(), x=(event.clientX-box.left)*$('preview').width/box.width, y=(event.clientY-box.top)*$('preview').height/box.height; const cx=Math.floor((x-layout.originX)/layout.scale+layout.bounds.minX), cy=Math.floor((y-layout.originY)/layout.scale+layout.bounds.minY); const hit=plan.pieces.find(piece=>piece.cells.some(cell=>cell.x===cx&&cell.y===cy)); if(hit){selectedId=hit.id;renderPieceControl();renderInspector();draw();} });
$('download').addEventListener('click', () => downloadJson(`decomposition-${input.id || 'plan'}.json`, plan, 2));
$('import').addEventListener('change', async event => { const file=event.target.files?.[0]; if(!file)return; try { const loaded=JSON.parse(await file.text()); if(!loaded || !Array.isArray(loaded.cells) || typeof loaded.id !== 'string') throw new Error('expected a RegionContextInput with id and cells'); if (generate(loaded)) $('status').textContent=`Loaded ${file.name}; its allocation was recomputed with the current policy.`; } catch(error) { $('status').textContent=`Import rejected: ${error.message}. The previous context remains active.`; } event.target.value=''; });
window.decompositionLabDebug = () => structuredClone({ input, plan, selectedId, selectedCandidateId, view, mode, analysis, preset: $('preset').value });
setPreset('balanced');
generate(decompositionExample($('shape').value));

let decompositionExtras = {}, optionsExtras = {};
function getDecompositionState() {
  return readDecompositionState({ ...decompositionExtras, tool: 'decomposition', version: 1, input, options: { ...optionsExtras, ...options() }, mode, view, shape: $('shape').value, preset: $('preset').value,
    ...(selectedId === undefined ? {} : { selectedId }), ...(selectedCandidateId === undefined ? {} : { selectedCandidateId }), tree: getTreeState() });
}
installDevLab({
  tool: 'decomposition',
  getState: getDecompositionState,
  setState(raw) {
    const next = readDecompositionState(raw);
    clearTimeout(updateTimer); updateTimer = undefined;
    const previousOptions = options();
    $('beam-width').value = String(next.options.beamWidth);
    $('residual-penalty').value = String(next.options.residualComponentPenalty);
    $('piece-penalty').value = String(next.options.piecePenalty);
    if (!generate(next.input)) {
      $('beam-width').value = String(previousOptions.beamWidth);
      $('residual-penalty').value = String(previousOptions.residualComponentPenalty);
      $('piece-penalty').value = String(previousOptions.piecePenalty);
      throw new Error($('status').textContent);
    }
    decompositionExtras = next; optionsExtras = next.options;
    $('shape').value = next.shape; $('preset').value = next.preset; syncOutputs();
    view = next.view; $('view').value = view;
    selectedId = plan.pieces.some(piece => piece.id === next.selectedId) ? next.selectedId : plan.pieces[0]?.id;
    selectedCandidateId = plan.candidates.some(candidate => candidate.id === next.selectedCandidateId) ? next.selectedCandidateId : plan.candidates[0]?.id;
    renderPieceControl(); renderCandidateControl(); renderInspector(); draw();
    setTreeState(next.tree); setMode(next.mode);
  },
  settled: async () => { while (updateTimer !== undefined) await new Promise(resolve => setTimeout(resolve, 150)); },
  describe: () => ({ mode, result: mode === 'tree' ? describeTree() : plan }),
  capture: () => $(mode === 'tree' ? 'tree-preview' : 'preview').toDataURL('image/png'),
  report: message => { $('status').textContent = message; },
});
