import { DEFAULT_KIT } from '/shared/simulation/rules.ts';
import { kitPortrait } from './actor-art.js';

// A roster refresh can change both the available kits and their artwork.
// Retain an offered selection and send a choice only on user activation.
export function createKitPicker(target, onChoice = () => {}) {
  const grid = document.createElement('div');
  grid.className = 'kit-picker-grid';
  const summary = document.createElement('p');
  summary.className = 'kit-picker-summary';
  summary.setAttribute('aria-live', 'polite');
  target.replaceChildren(grid, summary);
  let value = '', kits = [], signature = '';

  function select(id) {
    value = id;
    for (const button of grid.children) {
      button.setAttribute('aria-pressed', String(button.dataset.kit === value));
    }
    const selected = kits.find(kit => kit.id === value);
    summary.textContent = selected ? `${selected.name} / ${selected.skill}` : 'Loading kits…';
  }

  function portraitButton(kit) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.kit = kit.id;
    const img = document.createElement('img');
    img.src = kitPortrait(kit.id, kits);
    img.alt = '';
    const name = document.createElement('span');
    name.textContent = kit.name;
    button.append(img, name);
    button.onclick = () => {
      if (value === kit.id) return;
      select(kit.id);
      onChoice(kit.id);
    };
    return button;
  }

  function render(presentation, preferred = value) {
    const nextKits = presentation?.kits ?? [];
    const nextSignature = JSON.stringify(nextKits);
    const offered = id => nextKits.some(kit => kit.id === id);
    const fallback = offered(DEFAULT_KIT) ? DEFAULT_KIT : nextKits[0]?.id ?? '';
    const nextValue = offered(preferred) ? preferred : fallback;
    // Retain keyboard focus when a room update only changes the selection.
    if (signature !== nextSignature) {
      signature = nextSignature;
      kits = nextKits;
      grid.replaceChildren(...kits.map(portraitButton));
    } else if (value === nextValue) return value;
    select(nextValue);
    return value;
  }

  return { render, value: () => value };
}
