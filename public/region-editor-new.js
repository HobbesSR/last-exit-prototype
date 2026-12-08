import { REGION_SHAPES, newRegionLayout } from '/map/micro/region-examples.ts';
import { REGION_TYPES } from '/map/micro/region-types.ts';

export function bindNewRegionDialog(createDocument) {
  const dialog = document.getElementById('new-region-dialog');
  const form = document.getElementById('new-region-form');
  const type = document.getElementById('new-region-type');
  const shape = document.getElementById('new-region-shape');
  const width = document.getElementById('new-region-width');
  const height = document.getElementById('new-region-height');
  const count = document.getElementById('new-region-portal-count');
  const portalFields = document.getElementById('new-region-portals');
  const preview = document.getElementById('new-region-preview');
  const error = document.getElementById('new-region-error');
  const create = document.getElementById('new-region-create');
  let layout;
  let selected = [];

  for (const id of Object.keys(REGION_TYPES).sort()) type.add(new Option(id[0].toUpperCase() + id.slice(1), id));
  type.value = 'cover';
  for (const entry of REGION_SHAPES) shape.add(new Option(entry.name, entry.id));

  function renderPreview() {
    preview.replaceChildren();
    if (!layout) return;
    preview.setAttribute('viewBox', `-1 -1 ${Number(width.value) + 2} ${Number(height.value) + 2}`);
    const ns = 'http://www.w3.org/2000/svg';
    for (const cell of layout.brief.cells) {
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', cell.x);
      rect.setAttribute('y', cell.y);
      rect.setAttribute('width', '1');
      rect.setAttribute('height', '1');
      rect.setAttribute('class', 'new-region-cell');
      preview.append(rect);
    }
    for (const portal of layout.portalCandidates.filter(candidate => selected.includes(candidate.id))) {
      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', portal.x);
      line.setAttribute('y1', portal.y);
      line.setAttribute('x2', portal.x + (portal.axis === 'h' ? portal.length : 0));
      line.setAttribute('y2', portal.y + (portal.axis === 'v' ? portal.length : 0));
      line.setAttribute('class', 'new-region-portal');
      preview.append(line);
    }
  }

  function renderPortals() {
    portalFields.replaceChildren();
    const candidates = layout.portalCandidates;
    selected = selected.slice(0, Number(count.value)).filter(id => candidates.some(candidate => candidate.id === id));
    while (selected.length < Number(count.value)) {
      selected.push(candidates.find(candidate => !selected.includes(candidate.id)).id);
    }
    selected.forEach((id, index) => {
      const label = document.createElement('label');
      label.textContent = `Portal ${index + 1} location`;
      const select = document.createElement('select');
      select.id = `new-region-portal-${index}`;
      for (const candidate of candidates) {
        const option = new Option(`${candidate.axis === 'h' ? 'Horizontal' : 'Vertical'} at ${candidate.x}, ${candidate.y}`, candidate.id);
        option.disabled = candidate.id !== id && selected.includes(candidate.id);
        select.add(option);
      }
      select.value = id;
      select.addEventListener('change', () => {
        selected[index] = select.value;
        for (const [fieldIndex, field] of [...portalFields.querySelectorAll('select')].entries()) {
          for (const option of field.options) {
            option.disabled = option.value !== selected[fieldIndex] && selected.includes(option.value);
          }
        }
        renderPreview();
      });
      label.append(select);
      portalFields.append(label);
    });
  }

  function update() {
    error.textContent = '';
    layout = undefined;
    try {
      layout = newRegionLayout({ type: type.value, shape: shape.value, width: Number(width.value), height: Number(height.value) });
      count.max = String(layout.portalCandidates.length);
      const number = Number(count.value);
      if (!count.value || !Number.isInteger(number) || number < 0 || number > layout.portalCandidates.length) {
        throw new Error(`Portal count must be an integer from 0 to ${layout.portalCandidates.length}.`);
      }
      renderPortals();
      create.disabled = false;
    } catch (reason) {
      error.textContent = reason.message;
      create.disabled = true;
      portalFields.replaceChildren();
    }
    renderPreview();
  }

  for (const field of [type, shape, width, height, count]) field.addEventListener('input', update);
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
      const brief = { ...layout.brief, portals: selected.map(id => ({ ...layout.portalCandidates.find(candidate => candidate.id === id) })) };
      if (createDocument(brief) !== false) {
        dialog.close();
        document.getElementById('preview').focus();
      }
    } catch (reason) {
      error.textContent = reason.message;
    }
  });
}
