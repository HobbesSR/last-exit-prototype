import { REGION_SHAPES, newRegionLayout, resolveShapeParameters } from '/map/micro/region-examples.ts';
import { nearestFreeRun, pickAt, placePortals, portalMidpoint, runIsFree } from '/map/micro/region-portal-placement.ts';
import { REGION_TYPES } from '/map/micro/region-types.ts';

const ns = 'http://www.w3.org/2000/svg';
/** How far from a run, in cells, a press still picks it. */
const REACH = 1.25;
/** How far, in screen pixels, a press must travel to count as a drag rather than a click. */
const DRAG_THRESHOLD = 4;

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
  const unplacedNote = document.getElementById('new-region-unplaced');
  const addPortal = document.getElementById('new-region-add-portal');
  const error = document.getElementById('new-region-error');
  const create = document.getElementById('new-region-create');
  let layout;
  // The author's portals as placed, and those the current footprint has no room for. Placement
  // always starts from `intended`, so a footprint that shrinks and grows again gets them back.
  let intended;
  let selected = [];
  let unplaced = [];
  let parameterKey;
  // The footprint the current placement was made for; placement reruns only when it changes.
  let placedFor;
  const edited = new Map();
  let drag;

  for (const id of Object.keys(REGION_TYPES).sort()) type.add(new Option(id[0].toUpperCase() + id.slice(1), id));
  type.value = 'cover';
  for (const entry of REGION_SHAPES) shape.add(new Option(entry.name, entry.id));

  const typedParameters = () => Object.fromEntries([...edited].filter(([, value]) => Number.isFinite(value)));

  /** Rebuild the shape's fields when the shape or size changes; typed values are kept, clamped to the new ranges. */
  function renderParameters(w, h) {
    const key = `${shape.value} ${w}x${h}`;
    if (key === parameterKey) return;
    if (!parameterKey?.startsWith(`${shape.value} `)) edited.clear();
    parameterKey = key;
    parameterFields.replaceChildren();
    for (const { id, name, min, max, value } of resolveShapeParameters(shape.value, w, h, typedParameters(), { clamp: true })) {
      const label = document.createElement('label');
      label.textContent = name;
      const input = document.createElement('input');
      Object.assign(input, { id: `new-region-parameter-${id}`, type: 'number', min: String(min),
        max: String(max), step: '1', value: String(value), required: true });
      input.dataset.parameter = id;
      input.addEventListener('input', () => {
        edited.set(id, input.value === '' ? NaN : Number(input.value));
        update();
      });
      label.append(input);
      parameterFields.append(label);
    }
  }

  /** The values in the fields; later fields' bounds follow the earlier values. */
  function readParameters(w, h) {
    const values = {};
    for (const input of parameterFields.querySelectorAll('input')) values[input.dataset.parameter] = input.value === '' ? NaN : Number(input.value);
    for (const { id, min, max } of resolveShapeParameters(shape.value, w, h, values)) {
      const input = document.getElementById(`new-region-parameter-${id}`);
      input.min = String(min);
      input.max = String(max);
    }
    return values;
  }

  /** Record the author's own change: what is placed now, then anything still waiting for room. */
  function commitPortals() {
    intended = [...selected.map(portal => ({ ...portal })), ...unplaced];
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
      const { x, y } = portalMidpoint(portal);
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
    unplacedNote.textContent = unplaced.length
      ? `${unplaced.length} ${unplaced.length === 1 ? 'portal does' : 'portals do'} not fit this footprint. `
        + 'A larger footprint places them again; Create leaves them out.'
      : '';
    addPortal.disabled = !layout.portalRuns.some(run => runIsFree(run, selected));
    renderPreview(focusIndex);
  }

  function update() {
    error.textContent = '';
    layout = undefined;
    const w = Number(width.value), h = Number(height.value);
    try {
      renderParameters(w, h);
      layout = newRegionLayout({ type: type.value, shape: shape.value, width: w, height: h, parameters: readParameters(w, h) });
      intended ??= layout.portalCandidates.slice(0, 2).map(portal => ({ ...portal }));
      // Re-placing on an unchanged footprint would let a waiting portal refill a run the author just cleared.
      const footprint = layout.portalRuns.map(run => run.id).join(' ');
      if (footprint !== placedFor) {
        ({ placed: selected, unplaced } = placePortals(layout.portalRuns, intended));
        placedFor = footprint;
      }
      create.disabled = false;
    } catch (reason) {
      error.textContent = reason.message;
      create.disabled = true;
      addPortal.disabled = true;
      summary.textContent = '';
      unplacedNote.textContent = '';
      placedFor = undefined;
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
    const pick = pickAt(pointerCell(event), layout.portalRuns, selected, REACH);
    if (!pick) return;
    if ('run' in pick) {
      selected.push({ ...pick.run });
      commitPortals();
      renderPortals();
    }
    // A press on a new run has already acted; a press on a portal removes it unless it becomes a drag.
    drag = { index: 'run' in pick ? selected.length - 1 : pick.portal, startX: event.clientX,
      startY: event.clientY, dragging: 'run' in pick };
    event.preventDefault();
    preview.setPointerCapture(event.pointerId);
  });
  preview.addEventListener('pointermove', event => {
    if (!drag) return;
    if (!drag.dragging && Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) < DRAG_THRESHOLD) return;
    drag.dragging = true;
    const run = nearestFreeRun(pointerCell(event), layout.portalRuns, selected, drag.index);
    if (!run || run.id === selected[drag.index].id) return;
    selected[drag.index] = { ...run };
    commitPortals();
    renderPortals();
  });
  const endDrag = event => {
    if (!drag) return;
    if (!drag.dragging && event.type === 'pointerup') {
      selected.splice(drag.index, 1);
      commitPortals();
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
      commitPortals();
      renderPortals(Math.min(index, selected.length - 1));
    } else if (directions[event.key]) {
      const [dx, dy] = directions[event.key], from = portalMidpoint(selected[index]);
      let best, bestScore = Infinity;
      for (const run of layout.portalRuns) {
        if (run.id === selected[index].id || !runIsFree(run, selected, index)) continue;
        const to = portalMidpoint(run), ahead = (to.x - from.x) * dx + (to.y - from.y) * dy;
        const aside = Math.abs((to.x - from.x) * dy - (to.y - from.y) * dx);
        const score = ahead ** 2 + 4 * aside ** 2;
        if (ahead > 0 && score < bestScore) [best, bestScore] = [run, score];
      }
      if (best) {
        selected[index] = { ...best };
        commitPortals();
      }
      renderPortals(index);
    } else {
      return;
    }
    event.preventDefault();
  });

  addPortal.addEventListener('click', () => {
    if (!layout) return;
    const run = layout.portalCandidates.find(candidate => runIsFree(candidate, selected))
      ?? layout.portalRuns.find(candidate => runIsFree(candidate, selected));
    if (!run) return;
    selected.push({ ...run });
    commitPortals();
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
    // Every field already updates the layout as it changes; Create takes the placements the preview shows.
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
