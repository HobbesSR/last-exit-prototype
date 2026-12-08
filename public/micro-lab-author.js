import { PLACEABLES, buildPlaceable } from '/map/micro/placeables/index.ts';
import { demandShapes, placeableErrors } from '/map/micro/placeables/placeable.ts';
import {
  AUTHORED_OBSTACLE_KINDS,
  compileAuthoredReference,
  rotatePlaceableParams,
} from '/map/micro/authored-reference.ts';
import { outline, rect, transform } from '/shared/shape.ts';

function pointInPolygon(point, vertices) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i], b = vertices[j];
    const intersects = ((a.y > point.y) !== (b.y > point.y))
      && (point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x);
    if (intersects) inside = !inside;
  }
  return inside;
}

function snapWorld(world, cellSize, mode, altKey) {
  if (altKey || mode === 'free') {
    return { x: Math.round(world.x * 100) / 100, y: Math.round(world.y * 100) / 100 };
  }
  const step = mode === 'cell' ? cellSize : mode === 'half' ? cellSize / 2 : cellSize / 4;
  return { x: Math.round(world.x / step) * step, y: Math.round(world.y / step) * step };
}

function drawWorldShape(ctx, shape, project) {
  const pts = outline(shape);
  if (!pts.length) return;
  ctx.beginPath();
  pts.forEach((p, i) => {
    const q = project(p);
    i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
  });
  ctx.closePath();
}

function renderParamFields(container, placeable, params, onChange) {
  container.replaceChildren();
  for (const spec of placeable.params) {
    const label = document.createElement('label');
    label.title = spec.summary;
    if (spec.kind === 'boolean') {
      label.className = 'check';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.name = spec.name;
      input.checked = params[spec.name] === true;
      input.addEventListener('change', () => onChange({ ...params, [spec.name]: input.checked }));
      label.append(input, spec.name);
    } else if (spec.kind === 'enum') {
      label.append(spec.name);
      const select = document.createElement('select');
      select.name = spec.name;
      for (const value of spec.values) select.add(new Option(value, value));
      select.value = String(params[spec.name] ?? spec.values[0] ?? '');
      select.addEventListener('change', () => onChange({ ...params, [spec.name]: select.value }));
      label.append(select);
    } else {
      label.append(`${spec.name} (${spec.min}-${spec.max})`);
      const input = document.createElement('input');
      input.type = 'number';
      input.name = spec.name;
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = spec.kind === 'int' ? '1' : 'any';
      input.value = String(params[spec.name] ?? '');
      input.addEventListener('change', () => {
        const nextValue = input.value.trim() === '' ? undefined : Number(input.value);
        onChange({ ...params, [spec.name]: nextValue });
      });
      label.append(input);
    }
    container.append(label);
  }
}

export function createAuthorController(host) {
  const { $ } = host;
  const placeableIds = Object.keys(PLACEABLES).sort();
  const defaultPlaceable = PLACEABLES['cover-piece'] ? 'cover-piece' : placeableIds[0];

  const canvas = $('preview'), menu = $('author-context-menu');
  const toolButtons = [...document.querySelectorAll('[data-author-tool]')];
  const toolHints = {
    select: 'Drag objects or vertices \u00b7 Right-click for object actions',
    placeable: 'Click to place \u00b7 R rotates \u00b7 V selects',
    polygon: 'Click to add vertices \u00b7 Enter or click first point to close \u00b7 Esc cancels',
    hand: 'Drag to pan \u00b7 Scroll to zoom \u00b7 V selects',
  };
  let reference = null, savedReference = null;
  let warnings = [];
  let tool = 'select';
  let selectedId = null;
  let toolPlaceableId = defaultPlaceable;
  let toolParams = structuredClone(PLACEABLES[defaultPlaceable].examples[0]);
  let draftPolygon = [];
  let hoverWorld = null, hoverAlt = false;
  let dragAction = null;
  const undo = [], redo = [];

  $('author-placeable-id').replaceChildren(...placeableIds.map(id => new Option(id, id, false, id === defaultPlaceable)));
  const kindOptions = () => AUTHORED_OBSTACLE_KINDS.map(kind => new Option(kind, kind));
  $('author-poly-kind').replaceChildren(...kindOptions());
  $('author-sel-poly-kind').replaceChildren(...kindOptions());

  function entries() {
    if (!reference) return [];
    return [
      ...(reference.elements ?? []).map(item => ({ id: item.id, kind: 'generated', item, position: item.element, title: item.element.label, list: reference.elements })),
      ...(reference.loot ?? []).map((item, i) => ({ id: i + 1, kind: 'loot', item, position: item, title: `Loot \u00b7 ${item.kind ?? item.table}`, list: reference.loot })),
      ...(reference.coreElements ?? []).map((item, i) => ({ id: -i - 1, kind: 'core', item, position: item, title: item.kind, list: reference.coreElements })),
      ...reference.placeables.map(item => ({ id: item.id, kind: 'placeable', item, title: item.placeableId, list: reference.placeables })),
      ...reference.polygons.map(item => ({ id: item.id, kind: 'polygon', item, title: `${item.kind} polygon`, list: reference.polygons })),
    ];
  }

  const findSelected = () => entries().find(entry => entry.id === selectedId);

  function nextId(prefix) {
    const used = new Set(entries().map(entry => entry.id));
    let n = 1;
    while (used.has(`${prefix}-${n}`)) n++;
    return `${prefix}-${n}`;
  }

  const snapshot = () => ({ reference: structuredClone(reference), selectedId });
  function syncHistory() {
    $('author-undo').disabled = !undo.length;
    $('author-redo').disabled = !redo.length;
  }

  function remember(before) {
    undo.push(before);
    if (undo.length > 50) undo.shift();
    redo.length = 0;
    syncHistory();
  }

  function restoreHistory(from, to, message) {
    if (!from.length || dragAction) return false;
    to.push(snapshot());
    ({ reference, selectedId } = from.pop());
    $('author-notes').value = reference.notes;
    compileAndRender(message);
    syncHistory();
    return true;
  }

  function edit(mutate, message) {
    if (dragAction) return;
    const before = snapshot();
    mutate();
    remember(before);
    compileAndRender(message);
  }

  function placeableBox(item, cellSize) {
    try {
      const built = buildPlaceable(item.placeableId, item.params, cellSize);
      if (!('refused' in built)) {
        return {
          x: item.cell.x * cellSize,
          y: item.cell.y * cellSize,
          w: built.demand.body.w * cellSize,
          h: built.demand.body.h * cellSize,
          placed: built,
        };
      }
    } catch { /* fall back to single-cell handle */ }
    return { x: item.cell.x * cellSize, y: item.cell.y * cellSize, w: cellSize, h: cellSize, placed: null };
  }

  function syncToolUI() {
    for (const button of toolButtons) {
      button.disabled = !reference;
      button.setAttribute('aria-pressed', String(button.dataset.authorTool === tool));
    }
    $('author-hint').textContent = reference ? toolHints[tool] : '';
    $('author-placeable-controls').hidden = tool !== 'placeable';
    $('author-poly-controls').hidden = tool !== 'polygon';
    canvas.classList.toggle('tool-select', !!reference && tool === 'select');
    canvas.classList.toggle('tool-placeable', !!reference && tool === 'placeable');
    canvas.classList.toggle('tool-polygon', !!reference && tool === 'polygon');
    canvas.classList.toggle('tool-hand', !!reference && tool === 'hand');
    if (tool === 'placeable') {
      $('author-placeable-id').value = toolPlaceableId;
      renderParamFields($('author-placeable-params'), PLACEABLES[toolPlaceableId], toolParams, next => {
        const errors = placeableErrors(PLACEABLES[toolPlaceableId], next);
        if (errors.length) {
          host.setStatus(errors.join(' '));
          syncToolUI();
          return;
        }
        toolParams = next;
        syncToolUI();
        host.draw();
      });
      $('author-rotate-tool').disabled = !rotatePlaceableParams(PLACEABLES[toolPlaceableId], toolParams);
    }
  }

  function syncInspector() {
    const sel = findSelected();
    $('author-selected-controls').hidden = !sel;
    $('author-empty-inspector').hidden = !!sel;
    if (sel) {
      $('author-selected-title').textContent = sel.title;
      $('author-item-note').closest('label').hidden = !!sel.position && sel.kind !== 'generated';
      $('author-item-note').value = sel.item.note ?? '';
      $('author-selected-placeable').hidden = sel.kind !== 'placeable';
      $('author-selected-polygon').hidden = sel.kind !== 'polygon';
      $('author-selected-generated').hidden = !sel.position;
      if (sel.kind === 'placeable') {
        $('author-sel-cell-x').value = String(sel.item.cell.x);
        $('author-sel-cell-y').value = String(sel.item.cell.y);
        const desc = PLACEABLES[sel.item.placeableId];
        renderParamFields($('author-selected-params'), desc, sel.item.params, next => {
          const errors = placeableErrors(desc, next);
          if (errors.length) {
            host.setStatus(errors.join(' '));
            syncInspector();
            return;
          }
          edit(() => { sel.item.params = next; });
        });
        $('author-rotate-selected').disabled = !rotatePlaceableParams(desc, sel.item.params);
      } else if (sel.kind === 'polygon') {
        $('author-sel-poly-kind').value = sel.item.kind;
        $('author-sel-poly-points').textContent = `${sel.item.points.length} vertices`;
      } else {
        $('author-sel-generated-x').value = String(sel.position.x);
        $('author-sel-generated-y').value = String(sel.position.y);
      }
    }

    const list = $('author-items');
    const objects = entries().reverse();
    $('author-object-count').textContent = `${objects.length} ${objects.length === 1 ? 'object' : 'objects'}`;
    if (!objects.length) {
      const empty = document.createElement('li');
      empty.className = 'author-meta';
      empty.textContent = 'No objects in this region.';
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(...objects.map(entry => {
      const li = document.createElement('li'), btn = document.createElement('button');
      btn.type = 'button';
      if (entry.id === selectedId) btn.setAttribute('aria-current', 'true');
      const title = document.createElement('span');
      title.textContent = entry.title;
      btn.append(title);
      if (typeof entry.id === 'string') {
        const id = document.createElement('small');
        id.textContent = entry.id;
        btn.append(id);
      }
      if (entry.item.note) btn.title = entry.item.note;
      btn.addEventListener('click', () => { setTool('select'); select(entry.id); canvas.focus(); });
      btn.addEventListener('contextmenu', event => {
        event.preventDefault();
        select(entry.id);
        showMenu(event, objectActions());
      });
      li.append(btn);
      return li;
    }));
    if (sel) list.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', container: 'nearest' });
  }

  function select(id) {
    if (selectedId !== id) {
      selectedId = id;
      syncInspector();
      host.draw();
    }
  }

  function compileAndRender(statusText = 'Region updated.', precompiled, prebuiltState) {
    const compiled = precompiled ?? compileAuthoredReference(reference);
    warnings = compiled.warnings;
    syncInspector();
    host.applyCompiled(compiled, statusText, prebuiltState);
  }

  function enter(document, compiled, state) {
    reference = structuredClone(document);
    savedReference = JSON.stringify(reference);
    selectedId = null;
    draftPolygon = [];
    hoverWorld = null;
    dragAction = null;
    undo.length = redo.length = 0;
    tool = 'select';
    $('author-document-title').textContent = `${reference.brief.type[0].toUpperCase()}${reference.brief.type.slice(1)} region`;
    $('author-brief-summary').textContent = `${reference.brief.type} \u00b7 seed ${reference.brief.seed} \u00b7 ${reference.brief.cells.length} cells`;
    $('author-notes').value = reference.notes;
    $('author-panel').hidden = false;
    $('author-empty-canvas').hidden = true;
    syncHistory();
    syncToolUI();
    compileAndRender(`Opened ${reference.brief.type} region.`, compiled, state);
  }

  function setTool(nextTool) {
    if (!reference || tool === nextTool || dragAction) return;
    if (tool === 'polygon') draftPolygon = [];
    tool = nextTool;
    hoverWorld = null;
    syncToolUI();
    host.draw();
  }

  function commitPolygon() {
    if (!reference) return false;
    if (draftPolygon.length < 3) {
      host.setStatus('Need at least 3 vertices to close a polygon.');
      return false;
    }
    const id = nextId('poly');
    edit(() => {
      reference.polygons.push({ id, kind: $('author-poly-kind').value, points: draftPolygon });
      draftPolygon = [];
      selectedId = id;
    }, 'Added polygon.');
    return true;
  }

  function deleteSelected() {
    const sel = findSelected();
    if (!sel) return false;
    edit(() => {
      sel.list.splice(sel.list.indexOf(sel.item), 1);
      selectedId = null;
    }, `Removed ${sel.title}.`);
    return true;
  }

  function translate(sel, original, dx, dy) {
    if (sel.kind === 'polygon') {
      sel.item.points = original.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
      return;
    }
    const target = sel.position ?? sel.item.cell;
    const start = original.element ?? original.cell ?? original;
    target.x = start.x + dx;
    target.y = start.y + dy;
  }

  function duplicateSelected() {
    const sel = findSelected();
    if (!sel || sel.kind === 'core') return false;
    const copy = structuredClone(sel.item);
    const delta = sel.kind === 'placeable' ? 1 : host.getCellSize() / 2;
    edit(() => {
      if (typeof sel.id === 'string') copy.id = nextId(sel.kind);
      if (sel.kind === 'loot') delete copy.id;
      sel.list.push(copy);
      selectedId = sel.kind === 'loot' ? sel.list.length : copy.id;
      translate(findSelected(), sel.item, delta, delta);
    }, `Duplicated ${sel.title}.`);
    return true;
  }

  function rotateTool() {
    if (!reference) return false;
    const next = rotatePlaceableParams(PLACEABLES[toolPlaceableId], toolParams);
    if (!next) return false;
    toolParams = next;
    syncToolUI();
    host.draw();
    return true;
  }

  function rotateSelected() {
    if (!reference) return false;
    const sel = findSelected();
    if (sel?.kind !== 'placeable') return false;
    const next = rotatePlaceableParams(PLACEABLES[sel.item.placeableId], sel.item.params);
    if (!next) return false;
    edit(() => { sel.item.params = next; }, `Rotated ${sel.title}.`);
    return true;
  }

  function cancelPolygon() {
    draftPolygon = [];
    host.draw();
  }

  function selectedVertex(point) {
    const sel = findSelected();
    if (sel?.kind !== 'polygon') return -1;
    return sel.item.points.findIndex(p => {
      const hit = host.project(p);
      return Math.hypot(point.x - hit.x, point.y - hit.y) <= 8;
    });
  }

  function hitEdge(points, point) {
    let best = null;
    for (let i = 0; i < points.length; i++) {
      const start = points[i], end = points[(i + 1) % points.length];
      const a = host.project(start), b = host.project(end);
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const distance = Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
      if (distance <= 5 && (!best || distance < best.distance)) {
        best = { index: i, distance, t, point: { x: start.x + t * (end.x - start.x), y: start.y + t * (end.y - start.y) } };
      }
    }
    return best;
  }

  function hitObject(point, world) {
    const inside = (box) => world.x >= box.x && world.y >= box.y && world.x <= box.x + box.w && world.y <= box.y + box.h;
    const near = position => {
      const hit = host.project(position);
      return Math.hypot(point.x - hit.x, point.y - hit.y) <= 8;
    };
    return entries().reverse().find(sel => {
      if (sel.kind === 'polygon') {
        return pointInPolygon(world, sel.item.points) || hitEdge(sel.item.points, point);
      }
      if (sel.kind === 'placeable') return inside(placeableBox(sel.item, host.getCellSize()));
      if (sel.kind !== 'generated') return near(sel.position);
      return generatedShapes(sel.item.element).some(shape => pointInPolygon(world, outline(shape)));
    });
  }

  function generatedShapes(element) {
    const { x, y, template } = element;
    const shapes = template.parts.flatMap(part => {
      if (part.part === 'obstacle') return [transform(part.shape, x, y)];
      if (part.part === 'gate') return [rect(x + part.x - part.w / 2, y + part.y - part.h / 2, part.w, part.h)];
      return [];
    });
    return shapes.length ? shapes : [rect(x, y, template.w, template.h)];
  }

  function closeMenu(focusCanvas = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    if (focusCanvas) canvas.focus();
  }

  function objectActions(vertex = -1, edge = null) {
    const sel = findSelected();
    const actions = sel.kind === 'core' ? [] : [['Duplicate', duplicateSelected]];
    if (sel.kind === 'placeable' && rotatePlaceableParams(PLACEABLES[sel.item.placeableId], sel.item.params)) {
      actions.unshift(['Rotate', rotateSelected]);
    }
    if (vertex >= 0 && sel.item.points.length > 3) {
      actions.unshift(['Delete vertex', () => edit(() => sel.item.points.splice(vertex, 1), 'Removed vertex.')]);
    }
    if (edge && edge.t > .02 && edge.t < .98) {
      actions.unshift(['Insert vertex', () => edit(() => sel.item.points.splice(edge.index + 1, 0, edge.point), 'Inserted vertex.')]);
    }
    actions.push(['Delete object', deleteSelected]);
    return actions;
  }

  function showMenu(event, actions) {
    menu.replaceChildren(...actions.map(([label, action]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('role', 'menuitem');
      button.addEventListener('click', () => { closeMenu(true); action(); });
      return button;
    }));
    menu.hidden = false;
    menu.style.left = `${Math.max(4, Math.min(event.clientX, innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(event.clientY, innerHeight - menu.offsetHeight - 4))}px`;
    menu.firstElementChild.focus();
  }

  menu.addEventListener('keydown', event => {
    const buttons = [...menu.children], index = buttons.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      buttons[(index + delta + buttons.length) % buttons.length].focus();
      event.preventDefault();
      event.stopPropagation();
    }
    if (event.key === 'Tab') closeMenu();
  });
  document.addEventListener('pointerdown', event => { if (!menu.contains(event.target)) closeMenu(); });

  for (const button of toolButtons) button.addEventListener('click', () => {
    setTool(button.dataset.authorTool);
    canvas.focus();
  });
  $('author-undo').addEventListener('click', () => restoreHistory(undo, redo, 'Undid edit.'));
  $('author-redo').addEventListener('click', () => restoreHistory(redo, undo, 'Redid edit.'));

  // One undo step per text edit, with the latest text available to Save while focused.
  function noteInput(input, update) {
    let editingNote = false;
    input.addEventListener('blur', () => { editingNote = false; });
    input.addEventListener('input', () => {
      if (!reference) return;
      if (!editingNote) { remember(snapshot()); editingNote = true; }
      update(input.value);
    });
  }
  noteInput($('author-notes'), text => { reference.notes = text; });
  noteInput($('author-item-note'), text => {
    const sel = findSelected();
    if (!sel) return;
    if (text) sel.item.note = text;
    else delete sel.item.note;
  });
  $('author-clear').addEventListener('click', () => {
    if (!entries().length) return;
    edit(() => {
      for (const list of [reference.elements, reference.loot, reference.coreElements, reference.placeables, reference.polygons]) {
        if (list) list.length = 0;
      }
      draftPolygon = [];
      selectedId = null;
    }, 'Cleared region objects.');
  });
  $('author-placeable-id').addEventListener('change', event => {
    toolPlaceableId = event.target.value;
    toolParams = structuredClone(PLACEABLES[toolPlaceableId].examples[0]);
    syncToolUI();
    host.draw();
  });
  $('author-rotate-tool').addEventListener('click', rotateTool);
  $('author-poly-snap').addEventListener('change', host.draw);
  $('author-poly-finish').addEventListener('click', commitPolygon);
  $('author-poly-cancel').addEventListener('click', cancelPolygon);
  for (const axis of ['x', 'y']) {
    for (const target of ['cell', 'generated']) {
      const field = $(`author-sel-${target}-${axis}`);
      let focusedItem = null;
      field.addEventListener('focus', () => { focusedItem = findSelected(); });
      field.addEventListener('change', () => {
        const position = target === 'cell' ? focusedItem?.item.cell : focusedItem?.position;
        const value = field.valueAsNumber;
        if (!position || !entries().some(entry => entry.item === focusedItem.item)
          || !(target === 'cell' ? Number.isSafeInteger(value) : Number.isFinite(value))) {
          syncInspector();
          return;
        }
        if (position[axis] !== value) edit(() => { position[axis] = value; });
      });
    }
  }
  $('author-rotate-selected').addEventListener('click', rotateSelected);
  $('author-sel-poly-kind').addEventListener('change', event => {
    const sel = findSelected();
    if (sel?.kind === 'polygon') edit(() => { sel.item.kind = event.target.value; });
  });
  $('author-delete-selected').addEventListener('click', deleteSelected);
  syncToolUI();

  return {
    isActive: () => !!reference,
    enter,
    getBodyProfile: () => reference?.bodyProfile ?? reference?.brief.bodyProfile ?? 'live',
    getWarnings: () => warnings,
    isDirty: () => !!reference && (JSON.stringify(reference) !== savedReference || draftPolygon.length > 0),
    markSaved() { savedReference = JSON.stringify(reference); },
    debugState: () => reference ? { reference, tool, selectedId, warnings, draftCount: draftPolygon.length } : null,
    getDownloadPayload: () => reference ? {
      filename: `authored-${reference.brief.type}-${reference.brief.seed}.json`,
      data: reference,
    } : null,
    openMenu(event, point, world) {
      if (dragAction) return;
      if (tool === 'polygon' && draftPolygon.length) {
        showMenu(event, [
          ...(draftPolygon.length >= 3 ? [['Finish polygon', commitPolygon]] : []),
          ['Remove last point', () => { draftPolygon.pop(); host.draw(); }],
          ['Cancel polygon', cancelPolygon],
        ]);
        return;
      }
      const vertex = selectedVertex(point), hit = vertex < 0 ? hitObject(point, world) : findSelected();
      select(hit?.id ?? null);
      const edge = vertex < 0 && hit?.kind === 'polygon' ? hitEdge(hit.item.points, point) : null;
      showMenu(event, hit ? objectActions(vertex, edge) : [['Fit region', host.fitView]]);
    },
    onPointerDown(event, point, world) {
      if (!reference || tool === 'hand') return false;
      if (dragAction) return true;
      const cellSize = host.getCellSize();
      if (tool === 'placeable') {
        const id = nextId('placeable');
        const cell = { x: Math.floor(world.x / cellSize), y: Math.floor(world.y / cellSize) };
        edit(() => {
          reference.placeables.push({ id, placeableId: toolPlaceableId, params: structuredClone(toolParams), cell });
          selectedId = id;
        }, `Placed ${toolPlaceableId}.`);
        return true;
      }
      if (tool === 'polygon') {
        if (draftPolygon.length >= 3) {
          const first = host.project(draftPolygon[0]);
          if (Math.hypot(point.x - first.x, point.y - first.y) <= 10) {
            commitPolygon();
            return true;
          }
        }
        const vertex = snapWorld(world, cellSize, $('author-poly-snap').value, event.altKey);
        const prev = draftPolygon[draftPolygon.length - 1];
        if (!prev || vertex.x !== prev.x || vertex.y !== prev.y) {
          draftPolygon.push(vertex);
          host.draw();
        }
        return true;
      }

      const vertex = selectedVertex(point), sel = vertex >= 0 ? findSelected() : hitObject(point, world);
      select(sel?.id ?? null);
      if (sel) {
        dragAction = { sel, vertex, startWorld: world, original: structuredClone(sel.item), pointerId: event.pointerId, before: snapshot() };
        canvas.setPointerCapture(event.pointerId);
      }
      return true;
    },
    onPointerMove(event, world) {
      if (!reference) return;
      hoverWorld = world;
      hoverAlt = event.altKey;
      const cellSize = host.getCellSize(), snap = $('author-poly-snap').value;
      if (dragAction?.pointerId === event.pointerId) {
        const { sel, vertex, startWorld, original } = dragAction;
        if (vertex >= 0) {
          const point = original.points[vertex];
          sel.item.points[vertex] = snapWorld({ x: point.x + world.x - startWorld.x, y: point.y + world.y - startWorld.y }, cellSize, snap, event.altKey);
        } else {
          const delta = snapWorld({ x: world.x - startWorld.x, y: world.y - startWorld.y },
            cellSize, sel.kind === 'placeable' ? 'cell' : snap, sel.kind !== 'placeable' && event.altKey);
          const unit = sel.kind === 'placeable' ? cellSize : 1;
          translate(sel, original, delta.x / unit, delta.y / unit);
        }
        host.draw();
      } else if (tool === 'placeable' || draftPolygon.length) host.draw();
    },
    onPointerUp(event, cancelled) {
      if (dragAction?.pointerId !== event.pointerId) return;
      const { before, sel, original } = dragAction;
      dragAction = null;
      if (JSON.stringify(original) === JSON.stringify(sel.item)) return;
      if (cancelled) {
        reference = before.reference;
        host.draw();
        return;
      }
      remember(before);
      compileAndRender(`Moved ${sel.title}.`);
    },
    onPointerLeave() {
      hoverWorld = null;
      if (reference) host.draw();
    },
    onDoubleClick() {
      return tool === 'polygon' && draftPolygon.length >= 3 && commitPolygon();
    },
    onKeyDown(event) {
      if (!reference) return false;
      if (!menu.hidden && event.code === 'Escape') { closeMenu(true); return true; }
      if (!menu.hidden || dragAction) return false;
      if (event.ctrlKey || event.metaKey) {
        if (event.code === 'KeyZ') {
          if (event.shiftKey) restoreHistory(redo, undo, 'Redid edit.');
          else if (draftPolygon.length) { draftPolygon.pop(); host.draw(); }
          else restoreHistory(undo, redo, 'Undid edit.');
          return true;
        }
        if (event.code === 'KeyY') { restoreHistory(redo, undo, 'Redid edit.'); return true; }
        if (event.code === 'KeyD' && findSelected()) return duplicateSelected();
        return false;
      }
      if (event.code === 'Escape') {
        if (draftPolygon.length) cancelPolygon();
        else if (tool !== 'select') setTool('select');
        else select(null);
        return true;
      }
      if (draftPolygon.length) {
        if (event.code === 'Enter' && event.target === canvas) return commitPolygon();
        if (event.code === 'Backspace' || event.code === 'Delete') {
          draftPolygon.pop();
          host.draw();
          return true;
        }
      }
      if ((event.code === 'Delete' || event.code === 'Backspace') && findSelected()) return deleteSelected();
      if (event.code === 'KeyR' && !event.repeat) return tool === 'placeable' ? rotateTool() : rotateSelected();
      const nextTool = { KeyV: 'select', KeyP: 'placeable', KeyG: 'polygon', KeyH: 'hand' }[event.code];
      if (nextTool && !event.altKey) { setTool(nextTool); return true; }
      return false;
    },
    drawOverlay(ctx) {
      if (!reference) return;
      const cellSize = host.getCellSize();

      // Raw authored polygon outlines so users see their un-decomposed shape.
      for (const poly of reference.polygons) {
        const isSel = poly.id === selectedId;
        ctx.save();
        ctx.beginPath();
        poly.points.forEach((p, i) => {
          const q = host.project(p);
          i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
        });
        ctx.closePath();
        ctx.strokeStyle = isSel ? '#f2ca55' : '#8cd4a5';
        ctx.lineWidth = isSel ? 2.5 : 1.5;
        if (!isSel) ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.restore();
        if (isSel) {
          for (const pt of poly.points) {
            const p = host.project(pt);
            ctx.fillStyle = '#f2ca55';
            ctx.fillRect(p.x - 4, p.y - 4, 8, 8);
            ctx.strokeStyle = '#0b1515';
            ctx.lineWidth = 1;
            ctx.strokeRect(p.x - 4, p.y - 4, 8, 8);
          }
        }
      }

      // Selected placeable body and clear-demand boxes.
      const sel = findSelected();
      if (sel?.kind === 'placeable') {
        const box = placeableBox(sel.item, cellSize);
        if (box.placed) {
          const shapes = demandShapes(box.placed.demand, sel.item.cell.x, sel.item.cell.y, cellSize);
          shapes.forEach((shape, idx) => {
            ctx.save();
            drawWorldShape(ctx, shape, host.project);
            ctx.strokeStyle = idx === 0 ? '#f2ca55' : '#72d8d2';
            ctx.lineWidth = idx === 0 ? 2 : 1.5;
            if (idx > 0) ctx.setLineDash([4, 4]);
            ctx.stroke();
            ctx.restore();
          });
        } else {
          const tl = host.project({ x: box.x, y: box.y }), br = host.project({ x: box.x + box.w, y: box.y + box.h });
          ctx.strokeStyle = '#f2ca55';
          ctx.lineWidth = 2;
          ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
        }
      }

      if (sel?.position) {
        ctx.save();
        ctx.strokeStyle = '#f2ca55';
        ctx.lineWidth = 2;
        if (sel.kind === 'generated') {
          for (const shape of generatedShapes(sel.item.element)) {
            if (dragAction) ctx.fillStyle = '#f2ca5573';
            drawWorldShape(ctx, shape, host.project);
            if (dragAction) ctx.fill();
            ctx.stroke();
          }
        } else {
          const p = host.project(sel.position);
          ctx.strokeRect(p.x - 9, p.y - 9, 18, 18);
        }
        ctx.restore();
      }

      // Placeable ghost preview on hover.
      if (tool === 'placeable' && hoverWorld) {
        const cell = { x: Math.floor(hoverWorld.x / cellSize), y: Math.floor(hoverWorld.y / cellSize) };
        try {
          const placed = buildPlaceable(toolPlaceableId, toolParams, cellSize);
          if (!('refused' in placed)) {
            ctx.save();
            ctx.globalAlpha = 0.45;
            for (const el of placed.elements) {
              for (const part of el.template.parts) {
                if (part.part === 'obstacle') {
                  drawWorldShape(ctx, transform(part.shape, cell.x * cellSize + el.x, cell.y * cellSize + el.y), host.project);
                  ctx.fillStyle = '#b8ec76';
                  ctx.fill();
                }
              }
            }
            demandShapes(placed.demand, cell.x, cell.y, cellSize).forEach((shape, idx) => {
              drawWorldShape(ctx, shape, host.project);
              ctx.strokeStyle = idx === 0 ? '#b8ec76' : '#72d8d2';
              ctx.lineWidth = 1.5;
              if (idx > 0) ctx.setLineDash([4, 4]);
              ctx.stroke();
            });
            ctx.restore();
          }
        } catch { /* ignore invalid hover preview */ }
      }

      // In-progress polygon draft.
      if (tool === 'polygon' && draftPolygon.length) {
        ctx.save();
        ctx.beginPath();
        draftPolygon.forEach((pt, i) => {
          const p = host.project(pt);
          i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
        });
        if (hoverWorld) {
          const snapped = snapWorld(hoverWorld, cellSize, $('author-poly-snap').value, hoverAlt);
          const hp = host.project(snapped);
          ctx.lineTo(hp.x, hp.y);
        }
        ctx.strokeStyle = '#b8ec76';
        ctx.lineWidth = 2;
        ctx.stroke();
        draftPolygon.forEach((pt, i) => {
          const p = host.project(pt);
          ctx.fillStyle = i === 0 && draftPolygon.length >= 3 ? '#f2ca55' : '#b8ec76';
          ctx.beginPath();
          ctx.arc(p.x, p.y, i === 0 ? 5 : 3.5, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.restore();
      }
    },
  };
}
