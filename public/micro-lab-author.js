import { PLACEABLES, buildPlaceable } from '/map/micro/placeables/index.ts';
import { demandShapes, placeableErrors } from '/map/micro/placeables/placeable.ts';
import {
  AUTHORED_OBSTACLE_KINDS,
  compileAuthoredReference,
  createAuthoredReference,
  rotatePlaceableParams,
} from '/map/micro/authored-reference.ts';
import { outline, transform } from '/shared/shape.ts';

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

  let active = false;
  let reference = null;
  let warnings = [];
  let tool = 'select';
  let selectedId = null;
  let toolPlaceableId = defaultPlaceable;
  let toolParams = structuredClone(PLACEABLES[defaultPlaceable].examples[0]);
  let draftPolygon = [];
  let hoverWorld = null;
  let dragAction = null;

  $('author-placeable-id').replaceChildren(...placeableIds.map(id => new Option(id, id, false, id === defaultPlaceable)));
  const kindOptions = () => AUTHORED_OBSTACLE_KINDS.map(kind => new Option(kind, kind));
  $('author-poly-kind').replaceChildren(...kindOptions());
  $('author-sel-poly-kind').replaceChildren(...kindOptions());

  function findSelected() {
    if (!reference || !selectedId) return null;
    const placeable = reference.placeables.find(item => item.id === selectedId);
    if (placeable) return { kind: 'placeable', item: placeable };
    const polygon = reference.polygons.find(poly => poly.id === selectedId);
    if (polygon) return { kind: 'polygon', item: polygon };
    return null;
  }

  function nextId(prefix) {
    const used = new Set([
      ...(reference?.placeables.map(item => item.id) ?? []),
      ...(reference?.polygons.map(poly => poly.id) ?? []),
    ]);
    let n = 1;
    while (used.has(`${prefix}-${n}`)) n++;
    return `${prefix}-${n}`;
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
    $('author-tool').value = tool;
    $('author-placeable-controls').hidden = tool !== 'placeable';
    $('author-poly-controls').hidden = tool !== 'polygon';
    const canvas = $('preview');
    canvas.classList.toggle('tool-select', active && tool === 'select');
    canvas.classList.toggle('tool-placeable', active && tool === 'placeable');
    canvas.classList.toggle('tool-polygon', active && tool === 'polygon');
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
    if (sel) {
      $('author-selected-title').textContent = sel.kind === 'placeable'
        ? `${sel.item.id} (${sel.item.placeableId})`
        : `${sel.item.id} (${sel.item.kind} polygon)`;
      $('author-item-note').value = sel.item.note ?? '';
      if (sel.kind === 'placeable') {
        $('author-selected-placeable').hidden = false;
        $('author-selected-polygon').hidden = true;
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
          sel.item.params = next;
          compileAndRender();
        });
        $('author-rotate-selected').disabled = !rotatePlaceableParams(desc, sel.item.params);
      } else {
        $('author-selected-placeable').hidden = true;
        $('author-selected-polygon').hidden = false;
        $('author-sel-poly-kind').value = sel.item.kind;
        $('author-sel-poly-points').textContent = `${sel.item.points.length} vertices (raw outline preserved on export)`;
      }
    }

    const list = $('author-items');
    if (!reference) { list.replaceChildren(); return; }
    const entries = [
      ...reference.placeables.map(item => ({ id: item.id, title: `${item.id}: ${item.placeableId} @ (${item.cell.x}, ${item.cell.y})`, note: item.note })),
      ...reference.polygons.map(poly => ({ id: poly.id, title: `${poly.id}: ${poly.kind} (${poly.points.length} pts)`, note: poly.note })),
    ];
    if (!entries.length) {
      const empty = document.createElement('li');
      empty.className = 'author-meta';
      empty.textContent = 'No placed items yet.';
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(...entries.map(entry => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      if (entry.id === selectedId) btn.setAttribute('aria-current', 'true');
      const titleSpan = document.createElement('span');
      titleSpan.textContent = entry.title;
      btn.append(titleSpan);
      if (entry.note) {
        const noteSpan = document.createElement('span');
        noteSpan.className = 'author-item-note';
        noteSpan.textContent = entry.note.length > 48 ? `${entry.note.slice(0, 45)}...` : entry.note;
        btn.append(noteSpan);
      }
      btn.addEventListener('click', () => {
        selectedId = entry.id;
        syncInspector();
        host.draw();
      });
      li.append(btn);
      return li;
    }));
  }

  function compileAndRender(statusText, precompiled = null, prebuiltState = null) {
    if (!reference) return false;
    const compiled = precompiled ?? compileAuthoredReference(reference);
    warnings = compiled.warnings;
    host.applyCompiled(compiled, reference, statusText ?? `Authoring ${reference.brief.type} (${reference.placeables.length} placeables, ${reference.polygons.length} polygons).`, prebuiltState);
    syncInspector();
    return true;
  }

  function effectiveBodyProfile(ref) {
    return ref?.bodyProfile ?? ref?.brief?.bodyProfile ?? 'live';
  }

  function sameDraftTarget(brief, bodyProfile) {
    if (!reference) return false;
    return effectiveBodyProfile(reference) === (bodyProfile ?? brief?.bodyProfile ?? 'live')
      && JSON.stringify(reference.brief) === JSON.stringify(brief);
  }

  function enter(brief, existing = null, bodyProfile = undefined, precompiled = null, prebuiltState = null) {
    const resumed = !existing && sameDraftTarget(brief, bodyProfile);
    if (existing) reference = structuredClone(existing);
    else if (!resumed) reference = createAuthoredReference(brief, '', bodyProfile);
    active = true;
    if (!resumed) draftPolygon = [];
    hoverWorld = null;
    dragAction = null;
    if (!selectedId || (!reference.placeables.some(p => p.id === selectedId) && !reference.polygons.some(p => p.id === selectedId))) {
      selectedId = reference.placeables[0]?.id ?? reference.polygons[0]?.id ?? null;
    }
    $('author-brief-summary').textContent = `Brief ${reference.brief.id}: ${reference.brief.type}, ${reference.brief.cells.length} cells, seed ${reference.brief.seed}.`;
    $('author-notes').value = reference.notes;
    host.onModeChanged(true);
    syncToolUI();
    compileAndRender(existing
      ? `Loaded authored reference ${reference.brief.id} (${reference.placeables.length} placeables, ${reference.polygons.length} polygons).`
      : resumed
        ? `Resumed authored draft for ${reference.brief.type} (${reference.placeables.length} placeables, ${reference.polygons.length} polygons).`
        : `Author mode on ${reference.brief.type} brief (seed ${reference.brief.seed}).`, precompiled, prebuiltState);
  }

  function exit() {
    if (!active) return;
    active = false;
    hoverWorld = null;
    dragAction = null;
    warnings = [];
    host.onModeChanged(false);
  }

  function setTool(nextTool) {
    if (tool === nextTool) return;
    if (tool === 'polygon') draftPolygon = [];
    tool = nextTool;
    syncToolUI();
    host.draw();
  }

  function commitPolygon() {
    if (!active || !reference) return false;
    if (draftPolygon.length < 3) {
      host.setStatus('Need at least 3 vertices to close a polygon.');
      return false;
    }
    const id = nextId('poly');
    reference.polygons.push({
      id,
      kind: $('author-poly-kind').value,
      points: draftPolygon.map(p => ({ x: p.x, y: p.y })),
    });
    draftPolygon = [];
    selectedId = id;
    compileAndRender(`Added polygon ${id}.`);
    return true;
  }

  function deleteSelected() {
    if (!active || !reference || !selectedId) return false;
    const removed = selectedId;
    reference.placeables = reference.placeables.filter(item => item.id !== removed);
    reference.polygons = reference.polygons.filter(poly => poly.id !== removed);
    selectedId = reference.placeables[0]?.id ?? reference.polygons[0]?.id ?? null;
    compileAndRender(`Removed ${removed}.`);
    return true;
  }

  function rotateTool() {
    if (!active) return false;
    const next = rotatePlaceableParams(PLACEABLES[toolPlaceableId], toolParams);
    if (!next) return false;
    toolParams = next;
    syncToolUI();
    host.draw();
    return true;
  }

  function rotateSelected() {
    if (!active) return false;
    const sel = findSelected();
    if (sel?.kind !== 'placeable') return false;
    const next = rotatePlaceableParams(PLACEABLES[sel.item.placeableId], sel.item.params);
    if (!next) return false;
    sel.item.params = next;
    compileAndRender(`Rotated ${sel.item.id}.`);
    return true;
  }

  $('author-tool').addEventListener('change', event => setTool(event.target.value));
  $('author-notes').addEventListener('input', event => {
    if (reference) reference.notes = event.target.value;
  });
  $('author-clear').addEventListener('click', () => {
    if (!reference) return;
    reference.placeables = [];
    reference.polygons = [];
    draftPolygon = [];
    selectedId = null;
    compileAndRender('Cleared authored items.');
  });
  $('author-placeable-id').addEventListener('change', event => {
    toolPlaceableId = event.target.value;
    toolParams = structuredClone(PLACEABLES[toolPlaceableId].examples[0]);
    syncToolUI();
    host.draw();
  });
  $('author-rotate-tool').addEventListener('click', rotateTool);
  $('author-poly-finish').addEventListener('click', commitPolygon);
  $('author-poly-cancel').addEventListener('click', () => {
    draftPolygon = [];
    host.draw();
    host.setStatus('Cancelled draft polygon.');
  });
  $('author-sel-cell-x').addEventListener('change', event => {
    const sel = findSelected();
    const x = Number(event.target.value);
    if (sel?.kind === 'placeable' && Number.isSafeInteger(x)) {
      sel.item.cell.x = x;
      compileAndRender();
    } else syncInspector();
  });
  $('author-sel-cell-y').addEventListener('change', event => {
    const sel = findSelected();
    const y = Number(event.target.value);
    if (sel?.kind === 'placeable' && Number.isSafeInteger(y)) {
      sel.item.cell.y = y;
      compileAndRender();
    } else syncInspector();
  });
  $('author-rotate-selected').addEventListener('click', rotateSelected);
  $('author-sel-poly-kind').addEventListener('change', event => {
    const sel = findSelected();
    if (sel?.kind === 'polygon') {
      sel.item.kind = event.target.value;
      compileAndRender();
    }
  });
  $('author-item-note').addEventListener('input', event => {
    const sel = findSelected();
    if (!sel) return;
    const text = event.target.value;
    if (text) sel.item.note = text;
    else delete sel.item.note;
    const activeEl = document.activeElement;
    syncInspector();
    if (activeEl === $('author-item-note')) $('author-item-note').focus();
  });
  $('author-delete-selected').addEventListener('click', deleteSelected);

  return {
    isActive: () => active,
    enter,
    exit,
    getBodyProfile: () => effectiveBodyProfile(reference),
    getWarnings: () => warnings,
    debugState: () => active ? {
      reference: structuredClone(reference),
      tool,
      selectedId,
      warnings: [...warnings],
      draftCount: draftPolygon.length,
    } : null,
    getDownloadPayload: () => active && reference ? {
      filename: `authored-${reference.brief.type}-${reference.brief.seed}.json`,
      data: reference,
    } : null,
    onPointerDown(event, point, world) {
      if (!active || !reference) return false;
      const cellSize = host.getCellSize();
      if (tool === 'placeable') {
        const errors = placeableErrors(PLACEABLES[toolPlaceableId], toolParams);
        if (errors.length) {
          host.setStatus(errors.join(' '));
          return true;
        }
        const id = nextId('placeable');
        const cell = { x: Math.floor(world.x / cellSize), y: Math.floor(world.y / cellSize) };
        reference.placeables.push({
          id,
          placeableId: toolPlaceableId,
          params: structuredClone(toolParams),
          cell,
        });
        selectedId = id;
        compileAndRender(`Placed ${toolPlaceableId} at (${cell.x}, ${cell.y}).`);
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
        if (!prev || Math.hypot(vertex.x - prev.x, vertex.y - prev.y) > 1e-3) {
          draftPolygon.push(vertex);
          host.draw();
        }
        return true;
      }

      // Select / Move tool
      const sel = findSelected();
      if (sel?.kind === 'polygon') {
        for (let i = 0; i < sel.item.points.length; i++) {
          const handle = host.project(sel.item.points[i]);
          if (Math.hypot(point.x - handle.x, point.y - handle.y) <= 10) {
            dragAction = { kind: 'vertex', poly: sel.item, index: i };
            $('preview').setPointerCapture(event.pointerId);
            return true;
          }
        }
      }
      for (let i = reference.placeables.length - 1; i >= 0; i--) {
        const item = reference.placeables[i];
        const box = placeableBox(item, cellSize);
        if (world.x >= box.x && world.x <= box.x + box.w && world.y >= box.y && world.y <= box.y + box.h) {
          selectedId = item.id;
          dragAction = { kind: 'placeable', item, startCell: { ...item.cell }, startWorld: world };
          $('preview').setPointerCapture(event.pointerId);
          syncInspector();
          host.draw();
          return true;
        }
      }
      for (let i = reference.polygons.length - 1; i >= 0; i--) {
        const poly = reference.polygons[i];
        if (pointInPolygon(world, poly.points)) {
          selectedId = poly.id;
          syncInspector();
          host.draw();
          return true;
        }
      }
      return false;
    },
    onPointerMove(event, world) {
      if (!active || !reference) return;
      hoverWorld = world;
      const cellSize = host.getCellSize();
      if (dragAction?.kind === 'vertex') {
        dragAction.poly.points[dragAction.index] = snapWorld(world, cellSize, $('author-poly-snap').value, event.altKey);
        compileAndRender();
        return;
      }
      if (dragAction?.kind === 'placeable') {
        const dx = Math.round((world.x - dragAction.startWorld.x) / cellSize);
        const dy = Math.round((world.y - dragAction.startWorld.y) / cellSize);
        const nextX = dragAction.startCell.x + dx;
        const nextY = dragAction.startCell.y + dy;
        if (dragAction.item.cell.x !== nextX || dragAction.item.cell.y !== nextY) {
          dragAction.item.cell.x = nextX;
          dragAction.item.cell.y = nextY;
          compileAndRender();
        }
        return;
      }
      if (tool === 'placeable' || (tool === 'polygon' && draftPolygon.length > 0)) {
        host.draw();
      }
    },
    onPointerUp() {
      dragAction = null;
    },
    onDoubleClick() {
      if (!active || tool !== 'polygon') return false;
      if (draftPolygon.length >= 2) {
        const a = draftPolygon[draftPolygon.length - 1], b = draftPolygon[draftPolygon.length - 2];
        if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-3) draftPolygon.pop();
      }
      return draftPolygon.length >= 3 ? commitPolygon() : false;
    },
    onKeyDown(event) {
      if (!active) return false;
      if (event.code === 'Enter' && tool === 'polygon' && draftPolygon.length >= 3) {
        commitPolygon();
        return true;
      }
      if (event.code === 'Escape' && tool === 'polygon' && draftPolygon.length > 0) {
        draftPolygon = [];
        host.draw();
        return true;
      }
      if (event.code === 'Backspace' && tool === 'polygon' && draftPolygon.length > 0) {
        draftPolygon.pop();
        host.draw();
        return true;
      }
      if ((event.code === 'Delete' || event.code === 'Backspace') && selectedId) {
        deleteSelected();
        return true;
      }
      if (event.code === 'KeyR' && !event.repeat) {
        return tool === 'placeable' ? rotateTool() : rotateSelected();
      }
      return false;
    },
    drawOverlay(ctx) {
      if (!active || !reference) return;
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
          const snapped = snapWorld(hoverWorld, cellSize, $('author-poly-snap').value, false);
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
