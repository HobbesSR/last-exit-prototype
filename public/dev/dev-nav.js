import { bindTooltips } from '../interface/tooltip.js';
import { NOTICES_URL, bindNotices } from '../interface/notices.js';

export const DEV_NAV_GROUPS = [
  {
    id: 'overview',
    label: 'Overview',
    href: '/dev',
    matches: (path) => path === '/dev',
    items: [],
  },
  {
    id: 'macro',
    label: 'Macro Map',
    short: 'Macro',
    href: '/dev/map',
    matches: (path) => path === '/dev/map' || path.startsWith('/dev/map/'),
    items: [
      { href: '/dev/map#world', label: 'World', tab: 'world' },
      { href: '/dev/map#placement', label: 'Placement', tab: 'solve' },
      { href: '/dev/map#chain-library', label: 'Chain Library', tab: 'chain' },
    ],
  },
  {
    id: 'micro',
    label: 'Micro Map',
    short: 'Micro',
    href: '/dev/micro',
    matches: (path) => path === '/dev/micro' || path.startsWith('/dev/micro/'),
    items: [
      { href: '/dev/micro', label: 'Region Builder Explorer', short: 'Explorer' },
      { href: '/dev/micro/editor', label: 'Region Editor', short: 'Editor' },
      { href: '/dev/micro/placeables', label: 'Placeables' },
      { href: '/dev/micro/decomposition', label: 'Decomposition' },
      { href: '/dev/micro/generation', label: 'Generation Trace', short: 'Trace' },
    ],
  },
  {
    id: 'physics',
    label: 'Physics',
    href: '/dev/physics',
    matches: (path) =>
      path === '/dev/physics' ||
      path === '/dev/physics-lab.html' ||
      path.startsWith('/dev/physics/'),
    items: [],
  },
  {
    id: 'art',
    label: 'Appearance',
    short: 'Art',
    href: '/dev/art',
    matches: path => path === '/dev/art' || path === '/dev/art.html',
    items: [],
  },
];

export function normalizeDevPath(pathname) {
  const clean = String(pathname || '/').replace(/\/+$/, '');
  return clean || '/';
}

export function resolveDevNavRoute(pathname, hash = '') {
  const path = normalizeDevPath(pathname);
  const group = DEV_NAV_GROUPS.find(entry => entry.matches(path)) ?? null;
  // Micro pages have their own paths. Macro views share one document and its live draft.
  const activeItem = group?.id === 'macro'
    ? group.items.find(item => item.href === group.href + hash) ?? group.items[0]
    : group?.items.find(item => item.href === path) ?? null;
  return { path, group, activeItem };
}

function pageLink(item, active, local = false) {
  const classes = local ? 'sub-tab' : 'site-link';
  const tab = item.tab ? ` data-map-tab="${item.tab}"` : '';
  const id = local && item.tab ? ` id="${item.tab}Tab"` : '';
  const onMap = item.tab && normalizeDevPath(location.pathname) === '/dev/map';
  const href = onMap ? new URL(item.href, location.href).hash : item.href;
  const label = local && item.short
    ? `<span class="tab-label">${item.label}</span><span class="tab-short">${item.short}</span>`
    : item.label;
  return `<a${id}${tab} class="${classes}${active ? ' active' : ''}" href="${href}" aria-label="${item.label}"${active ? ' aria-current="page"' : ''}>${label}</a>`;
}

function siteMap(group, activeItem) {
  const tools = DEV_NAV_GROUPS.filter(entry => !entry.items.length);
  const maps = DEV_NAV_GROUPS.filter(entry => entry.items.length);
  return `<nav id="dev-site-map" popover aria-label="Site map">
    <div class="site-shortcuts">${tools.map(entry => pageLink(entry, entry === group)).join('')}</div>
    <div class="site-sections">
      ${maps.map(entry => `<div class="site-section">
        <span class="ui-eyebrow">${entry.label}</span>
        ${entry.items.map(item => pageLink(item, item === activeItem)).join('')}
      </div>`).join('')}
    </div>
    <div class="site-utilities">
      <a href="/" class="site-link">Back to game</a>
      <a href="${NOTICES_URL}" class="site-link" target="_blank" rel="noopener" data-notices>Notices</a>
    </div>
  </nav>`;
}

export function renderDevNav() {
  const { group, activeItem } = resolveDevNavRoute(location.pathname, location.hash);
  const [overview, ...tools] = DEV_NAV_GROUPS;
  const atOverview = !group || group === overview;
  const pages = atOverview ? tools : group.items;
  const wrapper = document.createElement('div');
  wrapper.className = 'global-tool-wrapper';
  const tabs = pages.length ? `<div class="app-nav" role="group" aria-label="${atOverview ? 'Tool groups' : group.label + ' pages'}">
    ${pages.map(item => pageLink(item, item === activeItem, true)).join('')}
  </div>` : '';

  wrapper.innerHTML = `
    <nav class="global-tool-nav" aria-label="Developer tools" data-group="${group?.id ?? 'overview'}">
      <div class="brand-breadcrumbs">
        <button type="button" class="site-map-toggle" popovertarget="dev-site-map" aria-label="Last Exit site map">
          <img src="/assets/mark.svg" alt="" width="22" height="22">
          <span>LAST <b>EXIT</b></span>
        </button>
        <span class="divider" aria-hidden="true">/</span>
        <a class="overview-link" href="${overview.href}"${atOverview ? ' aria-current="page"' : ''}>${overview.label}</a>
        ${atOverview ? '' : `<span class="divider" aria-hidden="true">/</span>
        <span class="current-group"${pages.length ? '' : ' aria-current="page"'}>${group.label}</span>`}
      </div>
      ${tabs}
      <div class="utility-links"></div>
    </nav>
    ${siteMap(group, activeItem)}`;
  const menu = wrapper.querySelector('#dev-site-map');
  // Escape dismisses the site map without also leaving an editor tool or walk mode.
  wrapper.addEventListener('keydown', event => {
    if (menu.matches(':popover-open')) event.stopPropagation();
  });
  menu.addEventListener('click', event => {
    if (event.target.closest('a')) menu.hidePopover();
  });
  document.body.prepend(wrapper);
}

if (typeof document !== 'undefined') {
  renderDevNav();
  // One binding serves every notices link on a dev page, the overview's included.
  bindNotices();
  bindTooltips();
  globalThis.lucide?.createIcons();
}
