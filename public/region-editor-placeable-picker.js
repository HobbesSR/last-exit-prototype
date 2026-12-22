import { filterPlaceableCatalog } from './region-editor-objects.js';

export function createPlaceablePicker({
  $, catalog, paletteItem, canOpen, selectedId, preview, select, syncToolUI, draw, focusCanvas,
}) {
  function choose(id, dialog = null) {
    select(id);
    dialog?.close();
    syncToolUI();
    if (dialog) {
      $('author-placeable-id').querySelector(`[data-kind="${id}"]`)?.scrollIntoView({ block: 'nearest' });
    }
    draw();
    if (dialog) focusCanvas();
  }

  function examplePreview(entry, width, height) {
    if (entry.sizeCategory) return preview(entry.id, width, height);
    const notice = document.createElement('span');
    notice.textContent = 'Footprint unavailable';
    notice.dataset.tip = `${entry.id} · first example`;
    return notice;
  }

  function buildPalette() {
    $('author-placeable-id').replaceChildren(...catalog.map(entry =>
      paletteItem(entry.id, entry.label, examplePreview(entry), () => choose(entry.id))));
    const familySelect = $('placeable-filter-family');
    const tagSelect = $('placeable-filter-tag');
    if (familySelect && familySelect.options.length <= 1) {
      for (const family of [...new Set(catalog.map(entry => entry.family))].sort()) {
        familySelect.add(new Option(family, family));
      }
    }
    if (tagSelect && tagSelect.options.length <= 1) {
      for (const tag of [...new Set(catalog.flatMap(entry => entry.tags))].sort()) {
        tagSelect.add(new Option(tag, tag));
      }
    }
  }

  function renderPlaceableDialog() {
    const grid = $('placeable-dialog-grid');
    if (!grid) return;
    const filtered = filterPlaceableCatalog(catalog, {
      family: $('placeable-filter-family').value,
      tag: $('placeable-filter-tag').value,
      size: $('placeable-filter-size').value,
      search: $('placeable-filter-search').value,
    });
    $('placeable-filter-count').textContent = `${filtered.length} of ${catalog.length} placeables`;
    if (!filtered.length) {
      const empty = document.createElement('p');
      empty.className = 'author-meta';
      empty.textContent = 'No placeables match those filters.';
      grid.replaceChildren(empty);
      return;
    }
    grid.replaceChildren(...filtered.map(entry => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'placeable-card';
      card.dataset.kind = entry.id;
      card.setAttribute('aria-pressed', String(entry.id === selectedId()));
      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'placeable-card-thumb';
      thumbWrap.append(examplePreview(entry, 96, 60));
      const head = document.createElement('div');
      head.className = 'placeable-card-title';
      const title = document.createElement('strong');
      title.textContent = entry.label;
      head.append(title);
      if (entry.sizeCategory) {
        const size = document.createElement('span');
        size.className = 'placeable-card-size';
        size.textContent = `${entry.width}\u00d7${entry.height}`;
        head.append(size);
      }
      const summary = document.createElement('p');
      summary.className = 'placeable-card-summary';
      summary.textContent = entry.summary;
      const tags = document.createElement('div');
      tags.className = 'placeable-card-tags';
      for (const label of [entry.family, ...entry.tags]) {
        const chip = document.createElement('span');
        chip.textContent = label;
        tags.append(chip);
      }
      card.append(thumbWrap, head, summary, tags);
      card.addEventListener('click', () => choose(entry.id, $('placeable-picker-dialog')));
      return card;
    }));
  }

  $('author-placeable-expand')?.addEventListener('click', () => {
    if (!canOpen()) return;
    renderPlaceableDialog();
    $('placeable-picker-dialog').showModal();
  });
  $('placeable-dialog-close')?.addEventListener('click', () => $('placeable-picker-dialog').close());
  $('placeable-filter-search')?.addEventListener('input', renderPlaceableDialog);
  for (const id of ['placeable-filter-family', 'placeable-filter-tag', 'placeable-filter-size']) {
    $(id)?.addEventListener('change', renderPlaceableDialog);
  }
  $('placeable-filter-reset')?.addEventListener('click', () => {
    $('placeable-filter-search').value = '';
    $('placeable-filter-family').value = '';
    $('placeable-filter-tag').value = '';
    $('placeable-filter-size').value = '';
    renderPlaceableDialog();
  });

  return { buildPalette };
}
