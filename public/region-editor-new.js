import { REGION_SHAPES, SHAPE_PARAMETERS, newRegionLayout, portalsOverlap } from '/map/micro/region-examples.ts';
import { REGION_TYPES } from '/map/micro/region-types.ts';

const ns = 'http://www.w3.org/2000/svg';
/** How far from a run, in cells, a press still picks it. */
const REACH = 1.25;

const midpoint = portal => ({
  x: portal.x + (portal.axis === 'h' ? portal.length / 2 : 0),
  y: portal.y + (portal.axis === 'v' ? portal.length / 2 : 0),
});

function distanceToRun(point, portal) {
  const along = portal.axis === 'h' ? point.x - portal.x : point.y - portal.y;
  const clamped = Math.min(portal.length, Math.max(0, along));
  const x = portal.x + (portal.axis === 'h' ? clamped : 0), y = portal.y + (portal.axis === 'v' ? clamped : 0);
  return Math.hypot(point.x - x, point.y - y);
}

const describe = portal => `${portal.axis === 'h' ? 'horizontal' : 'vertical'} at ${portal.x}, ${portal.y}`;

export function bindNewRegionDialog(createDocument) {
  const dialog = document.getElementById('new-region-dialog');
  const form = document.getElementById('new-region-form');
  const type = document.getElementById('new-region-type');
  const shape = document.getElementById('new-region-shape');
  const width = document.getElementById('new-region-width');
  const height = document.getElementById('new-region-height');
  const parameterFields = document.getElementById('new-region-parameters');
  const preview = document.getElementById('new-region-preview');
  const summary = document.getElementById('new-region-portal-summary');
  const addPortal = document.getElementById('new-region-add-portal');
  const error = document.getElementById('new-region-error');
  const create = document.getElementById('new-region-create');
  let layout;
  let selected;
  let parameterShape;
  let parameterSize;
  const edited = new Map();
  let drag;

  for (const id of Object.keys(REGION_TYPES).sort()) type.add(new Option(id[0].toUpperCase() + id.slice(1), id));
  type.value = 'cover';
  for (const entry of REGION_SHAPES) shape.add(new Option(entry.name, entry.id));

  /** The shape's own fields; values the author typed survive size changes, clamped to the new range. */
  function renderParameters(w, h) {
    if (parameterShape !== shape.value) edited.clear();
    if (parameterShape === shape.value && parameterSize === `${w}x${h}`) return;
    parameterShape = shape.value;
    parameterSize = `${w}x${h}`;
    parameterFields.replaceChildren();
    const values = {};
    for (const parameter of SHAPE_PARAMETERS[shape.value]) {
      const [min, max] = parameter.range(w, h, values);
      const typed = edited.get(parameter.id);
      const wanted = Number.isFinite(typed) ? typed : parameter.initial(w, h);
      values[parameter.id] = Math.min(max, Math.max(min, wanted));
      const label = document.createElement('label');
      label.textContent = parameter.name;
      const input = document.createElement('input');
      Object.assign(input, { id: `new-region-parameter-${parameter.id}`, type: 'number', min: String(min),
        max: String(max), step: '1', value: String(values[parameter.id]), required: true });
      input.dataset.parameter = parameter.id;
      input.addEventListener('input', () => {
        edited.set(parameter.id, Number(input.value));
        update();
      });
      label.append(input);
      parameterFields.append(label);
    }
  }

  function readParameters(w, h) {
    const values = {};
    for (const input of parameterFields.querySelectorAll('input')) {
      values[input.dataset.parameter] = Number(input.value);
    }
    // Later ranges depend on earlier values, so refresh the bounds shown to the author.
    const known = {};
    for (const parameter of SHAPE_PARAMETERS[shape.value]) {
      const [min, max] = parameter.range(w, h, known);
      const input = document.getElementById(`new-region-parameter-${parameter.id}`);
      input.min = String(min);
      input.max = String(max);
      known[parameter.id] = values[parameter.id];
    }
    return values;
  }

  const free = (run, except) => !selected.some((portal, index) => index !== except && portalsOverlap(portal, run));

  /** The free run under a point; among overlapping runs, the one centred nearest it. */
  function nearestRun(point, except, reach = Infinity) {
    let best, bestScore = Infinity;
    for (const run of layout.portalRuns) {
      const distance = distanceToRun(point, run);
      if (distance > reach || !free(run, except)) continue;
      const centre = midpoint(run), score = distance + 0.01 * Math.hypot(point.x - centre.x, point.y - centre.y);
      if (score < bestScore) [best, bestScore] = [run, score];
    }
    return best;
  }

  /** Keep the author's portals across footprint changes, moving each to the nearest free run if its own is gone. */
  function reconcilePortals() {
    if (!selected) {
      selected = layout.portalCandidates.slice(0, 2).map(portal => ({ ...portal }));
      return;
    }
    const previous = selected;
    selected = [];
    for (const portal of previous) {
      const same = layout.portalRuns.find(run => run.id === portal.id);
      const run = same && free(same) ? same : nearestRun(midpoint(portal));
      if (run) selected.push({ ...run });
    }
  }

  function renderPreview(focusIndex) {
    preview.replaceChildren();
    if (!layout) return;
    preview.setAttribute('viewBox', `-1.5 -1.5 ${Number(width.value) + 3} ${Number(height.value) + 3}`);
    for (const cell of layout.brief.cells) {
      const rect = document.createElementNS(ns, 'rect');
      for (const [name, value] of [['x', cell.x], ['y', cell.y], ['width', 1], ['height', 1]]) rect.setAttribute(name, value);
      rect.setAttribute('class', 'new-region-cell');
      preview.append(rect);
    }
    const line = (portal, className) => {
      const element = document.createElementNS(ns, 'line');
      element.setAttribute('x1', portal.x);
      element.setAttribute('y1', portal.y);
      element.setAttribute('x2', portal.x + (portal.axis === 'h' ? portal.length : 0));
      element.setAttribute('y2', portal.y + (portal.axis === 'v' ? portal.length : 0));
      element.setAttribute('class', className);
      return element;
    };
    for (const run of layout.portalRuns) preview.append(line(run, 'new-region-run'));
    selected.forEach((portal, index) => {
      const group = document.createElementNS(ns, 'g');
      group.setAttribute('class', 'new-region-portal');
      group.setAttribute('tabindex', '0');
      group.setAttribute('role', 'button');
      group.setAttribute('aria-label', `Portal ${index + 1}, ${describe(portal)}. Arrow keys move it; Delete removes it.`);
      group.dataset.index = String(index);
      group.append(line(portal, 'new-region-portal-line'));
      const label = document.createElementNS(ns, 'text');
      const { x, y } = midpoint(portal);
      label.setAttribute('x', x + (portal.axis === 'v' ? (portal.x === 0 ? -0.7 : 0.7) : 0));
      label.setAttribute('y', y + (portal.axis === 'h' ? (portal.y === 0 ? -0.6 : 1) : 0.35));
      label.setAttribute('class', 'new-region-portal-label');
      label.textContent = String(index + 1);
      group.append(label);
      preview.append(group);
    });
    if (focusIndex !== undefined) preview.querySelector(`[data-index="${focusIndex}"]`)?.focus();
  }

  function renderPortals(focusIndex) {
    summary.textContent = selected.length
      ? selected.map((portal, index) => `Portal ${index + 1}: ${describe(portal)}`).join('; ')
      : 'No portals.';
    addPortal.disabled = !layout.portalRuns.some(run => free(run));
    renderPreview(focusIndex);
  }

  function update() {
    error.textContent = '';
    layout = undefined;
    const w = Number(width.value), h = Number(height.value);
    try {
      renderParameters(w, h);
      layout = newRegionLayout({ type: type.value, shape: shape.value, width: w, height: h, parameters: readParameters(w, h) });
      reconcilePortals();
      create.disabled = false;
    } catch (reason) {
      error.textContent = reason.message;
      create.disabled = true;
      addPortal.disabled = true;
      summary.textContent = '';
      renderPreview();
      return;
    }
    renderPortals();
  }

  function pointerCell(event) {
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(preview.getScreenCTM().inverse());
    return { x: point.x, y: point.y };
  }

  preview.addEventListener('pointerdown', event => {
    if (!layout || event.button !== 0) return;
    const point = pointerCell(event);
    let index = -1, bestDistance = REACH;
    selected.forEach((portal, i) => {
      const distance = distanceToRun(point, portal);
      if (distance <= bestDistance) [index, bestDistance] = [i, distance];
    });
    if (index >= 0) {
      drag = { index, moved: false };
    } else {
      const run = nearestRun(point, undefined, REACH);
      if (!run) return;
      selected.push({ ...run });
      drag = { index: selected.length - 1, moved: true };
      renderPortals();
    }
    event.preventDefault();
    preview.setPointerCapture(event.pointerId);
  });
  preview.addEventListener('pointermove', event => {
    if (!drag) return;
    const run = nearestRun(pointerCell(event), drag.index);
    if (!run || run.id === selected[drag.index].id) return;
    selected[drag.index] = { ...run };
    drag.moved = true;
    renderPortals();
  });
  const endDrag = event => {
    if (!drag) return;
    // A press on a portal that never moved removes it.
    if (!drag.moved && event.type === 'pointerup') {
      selected.splice(drag.index, 1);
      renderPortals();
    }
    drag = undefined;
  };
  preview.addEventListener('pointerup', endDrag);
  preview.addEventListener('pointercancel', endDrag);

  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  preview.addEventListener('keydown', event => {
    const index = Number(event.target.closest?.('[data-index]')?.dataset.index);
    if (!layout || !Number.isInteger(index)) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      selected.splice(index, 1);
      renderPortals(Math.min(index, selected.length - 1));
    } else if (directions[event.key]) {
      const [dx, dy] = directions[event.key], from = midpoint(selected[index]);
      let best, bestScore = Infinity;
      for (const run of layout.portalRuns) {
        if (run.id === selected[index].id || !free(run, index)) continue;
        const to = midpoint(run), ahead = (to.x - from.x) * dx + (to.y - from.y) * dy;
        const aside = Math.abs((to.x - from.x) * dy - (to.y - from.y) * dx);
        const score = ahead ** 2 + 4 * aside ** 2;
        if (ahead > 0 && score < bestScore) [best, bestScore] = [run, score];
      }
      if (best) selected[index] = { ...best };
      renderPortals(index);
    } else {
      return;
    }
    event.preventDefault();
  });

  addPortal.addEventListener('click', () => {
    if (!layout) return;
    const run = layout.portalCandidates.find(candidate => free(candidate)) ?? layout.portalRuns.find(candidate => free(candidate));
    if (!run) return;
    selected.push({ ...run });
    renderPortals(selected.length - 1);
  });

  for (const field of [type, shape, width, height]) field.addEventListener('input', update);
  for (const id of ['new-region', 'new-region-empty']) {
    document.getElementById(id).addEventListener('click', () => {
      update();
      dialog.showModal();
    });
  }
  document.getElementById('new-region-cancel').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', event => {
    event.preventDefault();
    update();
    if (!layout || create.disabled) return;
    try {
      const brief = { ...layout.brief, portals: selected.map(portal => ({ ...portal })) };
      if (createDocument(brief) !== false) {
        dialog.close();
        document.getElementById('preview').focus();
      }
    } catch (reason) {
      error.textContent = reason.message;
    }
  });
}
