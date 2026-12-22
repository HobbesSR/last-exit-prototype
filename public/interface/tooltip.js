/** One delegated tooltip per page. A canvas can update its data-tip during
 * pointermove and opt into pointer positioning with data-tip-pointer. */
export function bindTooltips(signal) {
  const tip = document.getElementById('tooltip') ?? document.createElement('div');
  tip.id = 'tooltip';
  tip.className = 'ui-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  if (!tip.isConnected) document.body.append(tip);

  let owner, touch, timer, suppressed, described;
  const descriptions = element => (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  // Only remove a reference that this tooltip added. A label can wrap the focused field.
  function describe(element) {
    if (element === described) return;
    if (described) {
      const ids = descriptions(described).filter(id => id !== tip.id);
      if (ids.length) described.setAttribute('aria-describedby', ids.join(' '));
      else described.removeAttribute('aria-describedby');
    }
    described = null;
    if (!element) return;
    const ids = descriptions(element);
    if (ids.includes(tip.id)) return;
    element.setAttribute('aria-describedby', [...ids, tip.id].join(' '));
    described = element;
  }
  // Equipment counts, cooldowns and paint brushes can change while hovered.
  const updates = new MutationObserver(() => {
    if (owner?.isConnected) show(owner);
    else hide();
  });
  function hide() {
    updates.disconnect();
    describe(null);
    clearTimeout(timer);
    touch = null;
    owner = null;
    tip.hidden = true;
  }
  function show(target, pointer) {
    if (!target.dataset.tip) return hide();
    const host = target.closest('dialog[open]') ?? document.body;
    if (tip.parentElement !== host) host.append(tip);
    if (owner !== target) {
      updates.disconnect();
      if (!pointer) updates.observe(target, { attributes: true, attributeFilter: ['data-tip'] });
      owner = target;
    }
    if (tip.textContent !== target.dataset.tip) tip.textContent = target.dataset.tip;
    tip.hidden = false;
    const descriptionTarget = target.contains(document.activeElement) ? document.activeElement : target;
    describe(pointer ? null : descriptionTarget);
    const box = target.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const x = pointer ? pointer.clientX + 14 : box.left + (box.width - w) / 2;
    const y = pointer ? pointer.clientY + 14 : box.top > h + 14 ? box.top - h - 9 : box.bottom + 9;
    tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, x)) + 'px';
    tip.style.top = Math.max(8, Math.min(innerHeight - h - 8, y)) + 'px';
  }

  const listen = (type, handler, capture = false) => document.addEventListener(type, handler, { signal, capture });
  const control = event => event.target.closest?.('[data-tip]');
  function enter(event) {
    const target = control(event);
    if (target && event.pointerType !== 'touch' && !target.hasAttribute('data-tip-pointer')) show(target);
  }
  function leave(event) {
    if (owner && event.pointerType !== 'touch' && !owner.contains(event.relatedTarget)) hide();
  }
  listen('pointerover', enter);
  listen('pointerout', leave);
  listen('focusin', event => { if (event.target.matches(':focus-visible')) enter(event); });
  listen('focusout', leave);
  listen('keydown', event => { if (event.key === 'Escape') hide(); });
  listen('scroll', hide, true);
  listen('close', hide, true);
  window.addEventListener('blur', hide, { signal });
  signal?.addEventListener('abort', hide, { once: true });

  listen('pointerdown', event => {
    hide();
    const target = control(event);
    if (event.pointerType !== 'touch' || !target || target.hasAttribute('data-tip-pointer')) return;
    touch = event;
    timer = setTimeout(() => {
      if (!target.isConnected) return;
      show(target);
      navigator.vibrate?.(50);
    }, 500);
  });
  listen('pointermove', event => {
    if (event.pointerType === 'touch') {
      if (touch && Math.hypot(event.clientX - touch.clientX, event.clientY - touch.clientY) > 8) hide();
    } else if (event.target.hasAttribute?.('data-tip-pointer')) {
      show(event.target, event);
    }
  });
  listen('pointerup', event => {
    if (touch?.pointerId !== event.pointerId) return;
    suppressed = owner;
    setTimeout(() => { suppressed = null; }, 0);
    hide();
  });
  listen('pointercancel', hide);
  listen('click', event => {
    if (!suppressed?.contains(event.target)) return;
    suppressed = null;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  listen('contextmenu', event => {
    // Some browsers report contextmenu as a MouseEvent even for a long press.
    if (touch && (!event.pointerType || event.pointerType === 'touch') && control(event) === control(touch)) event.preventDefault();
  });
}
