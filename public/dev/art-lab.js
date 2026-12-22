// The Appearance Lab edits serializable inputs. Every pixel and probe comes from art-preview.
import { INSIDE_ZOOM, LOD_LOW_ZOOM, LOD_MEDIUM_ZOOM, playerZoom } from '../../shared/view.ts';
import { css, SWATCHES, THEMES, themeColors, resolveColorExpression } from '../palette.js';
import { normalizeArtState, exportOverrides, defaultArtView } from '../art-state.js';
import { appearanceMatrix, READABILITY_TIERS } from '../readability.js';
import { downloadJson, downloadUrl } from '../interface/download.js';
import { installDevLab } from './dev-lab.js';
import { ART_BUILDING_KITS, ART_SCENE_PRESETS } from './art-scene.js';
import { mountArtPreview } from './art-preview.js';

const el = id => document.getElementById(id);
const frame = el('art-frame');
const defaultSize = { width: 1200, height: 800 };
const swatches = Object.entries(SWATCHES).flatMap(([group, entries]) =>
  typeof entries === 'object' ? Object.keys(entries).map(name => group + '.' + name) : []);
let state = normalizeArtState();
let preview, comparison, description, drag;
let pending = Promise.resolve();
let comparisonKey, matrixKey;

function status(message, error = false) {
  el('status').textContent = message;
  el('status').classList.toggle('error', error);
}
function node(tag, className = '', text = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}
function choices(id, entries, selected = el(id).value) {
  const select = el(id);
  select.replaceChildren(...entries.map(entry => typeof entry === 'string'
    ? new Option(entry, entry) : new Option(entry[1], entry[0])));
  if ([...select.options].some(option => option.value === selected)) select.value = selected;
}

function renderMatrix() {
  const options = { lighting: state.lighting, wear: state.wear, overrides: state.overrides };
  const key = JSON.stringify(options);
  if (key === matrixKey) return;
  const rows = appearanceMatrix({ options });
  el('summary').textContent = rows.filter(row => !row.assessment.pass).length + ' failing of ' + rows.length;
  el('matrix').replaceChildren(...rows.map(({ theme, field, subject, substrate, assessment }) => {
    const row = node('div', 'row');
    row.append(node('span', '', [theme, field, subject, substrate].join(' · ')), verdict(assessment));
    return row;
  }));
  matrixKey = key;
}
function verdict(result) {
  if (!result) return node('span', 'sample', 'Outside view');
  const rounded = result.fillRatio.toFixed(2);
  const { fillMin, compositeFillMin, fillMax } = READABILITY_TIERS[result.tier];
  // Rounding a near miss to the threshold would make the verdict look wrong.
  let bound = '';
  if ([fillMin, compositeFillMin].includes(Number(rounded)) && result.fillRatio < Number(rounded)) bound = '<';
  if (fillMax === Number(rounded) && result.fillRatio > fillMax) bound = '>';
  const badge = node('span', result.pass ? 'pass' : 'fail', (result.pass ? 'Pass ' : 'Fail ') + bound + rounded + '×');
  badge.dataset.tip = result.rule;
  return badge;
}
function sample(name, color) {
  const row = node('div', 'row sample', name);
  const chip = node('i');
  chip.style.backgroundColor = color ?? 'transparent';
  row.append(chip, color ?? 'Outside view');
  return row;
}
function renderProbes() {
  el('probes').replaceChildren(...description.probes.map(probe => {
    const card = node('div', 'probe');
    const title = node('div', 'row');
    title.append(node('strong', '', probe.id + ' · Tier ' + probe.tier), verdict(probe.assessment));
    card.append(title, sample('Rendered', probe.rendered?.css), sample('Substrate', probe.substrate.css),
      sample('Predicted', css(probe.predicted.displayFill)), node('p', '', probe.predicted.source));
    return card;
  }));
  el('clear').disabled = !description.probes.length;
}

function renderOverlay() {
  const { width, height } = description.viewport;
  const origin = preview.worldAtPixel(0, 0);
  const scale = description.view.zoom;
  const overlay = el('overlay');
  overlay.replaceChildren();
  function mark(point, className) {
    const box = node('div', className);
    box.style.left = 100 * (point.x - origin.x) * scale / width + '%';
    box.style.top = 100 * (point.y - origin.y) * scale / height + '%';
    overlay.append(box);
    return box;
  }
  for (const probe of description.probes) mark(probe, 'pin');
  if (!el('boundaries').checked) return;
  for (const { id, bounds } of description.fields) {
    const box = mark(bounds, 'field');
    box.dataset.id = id;
    box.classList.toggle('active', id === el('field').value);
    box.style.width = 100 * bounds.w * scale / width + '%';
    box.style.height = 100 * bounds.h * scale / height + '%';
    box.append(node('b'));
  }
}
function fields() {
  return state.overrides.lighting?.fields ?? description.fields;
}
function renderFields() {
  const items = fields();
  const active = items.find(field => field.id === state.selectedField) ?? items[0];
  el('boundaries').checked = !!state.showBounds;
  choices('field', items.map(field => field.id), active?.id);
  el('field-controls').hidden = !active;
  el('field').disabled = el('remove').disabled = !active;
  if (!active) return;
  el('tint').value = css(resolveColorExpression(active.tint ?? 'cobaltBlue', state.overrides.swatches));
  el('intensity').value = active.intensity ?? 0.35;
  el('falloff').value = active.falloff ?? 0;
}
function setFields(items, selection = {}) {
  update({ ...selection, overrides: { ...state.overrides, lighting: { ...state.overrides.lighting, fields: items } } });
}
function editField(changes) {
  setFields(fields().map(field => field.id === el('field').value ? { ...field, ...changes } : field));
}

function roleNames() {
  if (el('scope').value === 'swatch') return swatches;
  return Object.entries(themeColors(state.theme, state.overrides)).flatMap(([role, value]) =>
    Array.isArray(value) ? value.map((_, i) => role + '.' + i) : [role]);
}
function colorSelection() {
  const name = el('role').value;
  const overrides = state.overrides;
  if (el('scope').value === 'swatch') {
    return { name, value: resolveColorExpression(name, overrides.swatches), expression: overrides.swatches?.[name] };
  }
  const [role, index] = name.split('.');
  const colors = themeColors(state.theme, overrides)[role];
  const edited = overrides.themes?.[state.theme]?.[role];
  return { name: role, index, value: index === undefined ? colors : colors[index],
    expression: index === undefined ? edited : edited?.[index] };
}
function renderColor() {
  const { value, expression } = colorSelection();
  el('colour').value = css(value);
  if (document.activeElement !== el('expression')) {
    el('expression').value = typeof expression === 'string' ? expression : css(value);
  }
  el('revert').disabled = expression == null;
}
function setColor(expression) {
  const overrides = structuredClone(state.overrides);
  const { name, index } = colorSelection();
  let target;
  if (el('scope').value === 'swatch') target = overrides.swatches ??= {};
  else {
    overrides.themes ??= {};
    target = overrides.themes[state.theme] ??= {};
  }
  if (expression == null) delete target[name];
  else if (index === undefined) target[name] = expression;
  else {
    target[name] ??= themeColors(state.theme, overrides)[name].map(css);
    target[name][index] = expression;
  }
  update({ overrides });
}
function renderControls() {
  for (const name of ['scene', 'theme', 'roofs']) el(name).value = state[name];
  for (const name of ['lighting', 'wear', 'fog', 'grayscale']) el(name).checked = !!state[name];
  el('kit').value = state.kit ?? (state.scene === 'kits' ? 'all' : ART_BUILDING_KITS[0]);
  el('tier').value = state.tier ?? '';
  el('seed').value = state.scene === 'kits' ? state.seed ?? 585 : 585;
  const { width, height } = description.viewport;
  const zooms = [[playerZoom(width, height), 'Player'], [INSIDE_ZOOM, 'Inside'],
    [LOD_MEDIUM_ZOOM + 0.01, 'Above medium'], [LOD_MEDIUM_ZOOM - 0.01, 'Below medium'],
    [LOD_LOW_ZOOM + 0.01, 'Above low'], [LOD_LOW_ZOOM - 0.01, 'Below low']];
  if (!zooms.some(([zoom]) => zoom === state.view.zoom)) zooms.unshift([state.view.zoom, 'Custom']);
  choices('zoom', zooms.map(([zoom, label]) => [zoom, label + ' · ' + zoom.toFixed(2) + '×']), String(state.view.zoom));
  choices('role', roleNames(), el('role').value || 'ground');
  renderColor();
  renderFields();
}

// Render one complete row per kit with the same renderer, independently of the main camera.
async function renderComparison(input) {
  const { theme, wear, lighting, overrides, grayscale, roofs } = input;
  const kit = el('kit').value;
  const seed = Number(el('seed').value);
  const key = JSON.stringify({ theme, wear, lighting, overrides, grayscale, roofs, kit, seed });
  if (key === comparisonKey) return;
  if (!comparison) {
    const host = document.createElement('div');
    host.hidden = true;
    document.body.append(host);
    comparison = await mountArtPreview(host, { viewport: { width: 780, height: 240 } });
  }
  const rows = kit === 'all' ? ART_BUILDING_KITS : [kit];
  const buttons = [];
  for (const family of rows) {
    const result = await comparison.render({ scene: 'kits', kit: family, seed, theme, wear, lighting,
      overrides, grayscale: !!grayscale, roofs, probes: [], view: { x: 620, y: 300, zoom: 1 } });
    if (input !== state) return;
    const origin = comparison.worldAtPixel(0, 0);
    for (const item of result.comparisons) {
      const button = node('button', 'ui-button');
      button.type = 'button';
      const canvas = node('canvas');
      canvas.width = 260;
      canvas.height = 240;
      const context = canvas.getContext('2d');
      if (grayscale) context.filter = 'grayscale(1)';
      context.drawImage(comparison.fixture.game.canvas, item.x - origin.x - 130, item.y - origin.y - 120,
        260, 240, 0, 0, 260, 240);
      button.append(canvas, item.kit + ' · ' + item.tier);
      button.onclick = () => inspect(item.kit, item.tier);
      buttons.push(button);
    }
  }
  el('strip').replaceChildren(...buttons);
  comparisonKey = key;
}

async function render(input) {
  if (input !== state) return; // Coalesce slider and pan events while the last frame is settling.
  const { width, height } = input.viewport ?? defaultSize;
  if (!preview) preview = await mountArtPreview(el('preview'), { viewport: { width, height } });
  else if (preview.fixture.game.canvas.width !== width || preview.fixture.game.canvas.height !== height) {
    await preview.resize(width, height);
  }
  frame.style.setProperty('--aspect', width / height);
  const result = await preview.render(input);
  if (input !== state) return;
  description = result;
  renderControls();
  renderOverlay();
  renderProbes();
  renderMatrix();
  status(result.viewport.width + ' × ' + result.viewport.height + ' · ' + state.view.zoom.toFixed(2) + '×');
  await renderComparison(input);
}
function apply(value) {
  const input = normalizeArtState(value);
  state = input;
  pending = pending.catch(() => {}).then(() => render(input));
  return pending;
}
function update(changes) {
  const failure = error => status(error.message, true);
  try { apply({ ...state, ...changes }).catch(failure); }
  catch (error) { failure(error); }
}
function inspect(kit = el('kit').value, tier = el('tier').value) {
  const view = defaultArtView({ scene: 'kits', kit, tier });
  update({ scene: 'kits', kit, tier: tier || undefined, seed: Number(el('seed').value), probes: undefined, view });
}
function zoomTo(zoom) {
  update({ view: { ...state.view, zoom: Math.max(0.05, Math.min(6, zoom)) } });
}

choices('scene', ART_SCENE_PRESETS.map(({ id, label }) => [id, label]));
choices('theme', Object.entries(THEMES).map(([id, theme]) => [id, theme.label]));
choices('kit', [...ART_BUILDING_KITS, ['all', 'All kits']]);
choices('source', swatches, 'urban.nightAsphalt');
choices('target', swatches, 'legacy.dirtyCream');
el('scene').onchange = event => {
  const scene = event.target.value;
  if (scene === 'kits') inspect();
  else update({ scene, view: defaultArtView({ scene }), probes: undefined, seed: undefined, kit: undefined, tier: undefined });
};
for (const id of ['theme', 'roofs']) el(id).onchange = () => update({ [id]: el(id).value });
for (const id of ['lighting', 'wear', 'fog', 'grayscale']) el(id).onchange = () => update({ [id]: el(id).checked });
el('scope').onchange = () => { choices('role', roleNames()); renderColor(); };
el('role').onchange = renderColor;
el('colour').oninput = () => setColor(el('colour').value);
el('expression').onchange = () => setColor(el('expression').value.trim());
el('mix').onclick = () => { el('blend').hidden = !el('blend').hidden; };
function mixInput(id) {
  const name = el(id).value;
  // Mixing a swatch with its own original colour must not create a cycle.
  return el('scope').value === 'swatch' && el('role').value === name ? css(resolveColorExpression(name)) : name;
}
for (const id of ['source', 'target', 'ratio']) el(id).oninput = () =>
  setColor(`mix(${mixInput('source')}, ${mixInput('target')}, ${el('ratio').value})`);
el('revert').onclick = () => setColor(null);
el('reset').onclick = () => update({ overrides: {}, selectedField: undefined });
el('export').onclick = () => downloadJson('appearance.json', { state, patch: exportOverrides(state) }, 2);
el('capture').onclick = async () => {
  await pending;
  downloadUrl(await preview.capture(), state.scene + '-' + state.theme + '.png');
};
el('boundaries').onchange = () => update({ showBounds: el('boundaries').checked });
el('field').onchange = () => update({ selectedField: el('field').value });
el('add').onclick = () => {
  const items = fields();
  let i = 1;
  while (items.some(item => item.id === 'field-' + i)) i++;
  const selectedField = 'field-' + i;
  const { x, y } = state.view;
  setFields([...items, { id: selectedField, bounds: { x: x - 120, y: y - 90, w: 240, h: 180 },
    tint: 'cobaltBlue', intensity: 0.4, falloff: 40 }], { selectedField, showBounds: true });
};
el('remove').onclick = () => setFields(fields().filter(item => item.id !== el('field').value), { selectedField: undefined });
el('tint').oninput = () => editField({ tint: el('tint').value });
for (const id of ['intensity', 'falloff']) el(id).oninput = () => editField({ [id]: Number(el(id).value) });
el('zoom').onchange = () => zoomTo(Number(el('zoom').value));
el('out').onclick = () => zoomTo(state.view.zoom / 1.25);
el('in').onclick = () => zoomTo(state.view.zoom * 1.25);
el('home').onclick = () => update({ view: defaultArtView(state) });
el('clear').onclick = () => update({ probes: [] });
el('inspect').onclick = () => inspect();
for (const id of ['kit', 'tier', 'seed']) el(id).onchange = () => inspect();

frame.onwheel = event => {
  event.preventDefault();
  zoomTo(state.view.zoom * Math.exp(-event.deltaY / 800));
};
frame.onpointerdown = event => {
  if (!description || event.button !== 0 || !event.isPrimary) return;
  const field = event.target.closest('.field');
  if (field) {
    el('field').value = field.dataset.id;
    update({ selectedField: field.dataset.id });
  }
  const rect = frame.getBoundingClientRect();
  const ratio = description.viewport.width / rect.width;
  drag = { x: event.clientX, y: event.clientY, view: state.view, ratio,
    point: preview.worldAtPixel((event.clientX - rect.left) * ratio, (event.clientY - rect.top) * ratio),
    bounds: field && fields().find(item => item.id === el('field').value).bounds,
    resize: event.target.tagName === 'B' };
  frame.setPointerCapture(event.pointerId);
};
frame.onpointermove = event => {
  if (!drag || !frame.hasPointerCapture(event.pointerId)) return;
  const { view, bounds, ratio } = drag;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 3) return;
  drag.moved = true;
  const x = dx * ratio / view.zoom, y = dy * ratio / view.zoom;
  if (!bounds) update({ view: { ...view, x: view.x - x, y: view.y - y } });
  else if (drag.resize) editField({ bounds: { ...bounds, w: Math.max(1, bounds.w + x), h: Math.max(1, bounds.h + y) } });
  else editField({ bounds: { ...bounds, x: bounds.x + x, y: bounds.y + y } });
};
frame.onpointerup = event => {
  if (!drag || !frame.hasPointerCapture(event.pointerId)) return;
  if (!drag.moved && !drag.bounds) {
    const probes = state.probes ?? description.probes.map(({ id, x, y, tier, obstacleId, buildingId, substrate }) =>
      ({ id, x, y, tier, obstacleId, buildingId, substrate: { x: substrate.x, y: substrate.y } }));
    update({ probes: [...probes, { id: 'Pin ' + (probes.length + 1), ...drag.point, tier: 2 }] });
  }
  drag = null;
};
frame.onlostpointercapture = () => { drag = null; };

installDevLab({
  tool: 'art', ownsState: true, start: () => apply(state), getState: () => state, setState: apply,
  settled: () => pending, describe: () => description, capture: async () => { await pending; return preview.capture(); },
  report: message => status(message, true),
});
