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
    href: '/dev/map',
    matches: (path) => path === '/dev/map' || path.startsWith('/dev/map/'),
    items: [],
  },
  {
    id: 'micro',
    label: 'Micro Map',
    href: '/dev/micro',
    matches: (path) => path === '/dev/micro' || path.startsWith('/dev/micro/'),
    items: [
      { href: '/dev/micro', label: 'Region Builder Explorer' },
      { href: '/dev/micro/editor', label: 'Region Editor' },
      { href: '/dev/micro/placeables', label: 'Placeables' },
      { href: '/dev/micro/decomposition', label: 'Decomposition' },
      { href: '/dev/micro/generation', label: 'Generation Trace' },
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
    href: '/dev/art',
    matches: path => path === '/dev/art' || path === '/dev/art.html',
    items: [],
  },
];

export function normalizeDevPath(pathname) {
  const clean = String(pathname || '/').replace(/\/+$/, '');
  return clean || '/';
}

export function resolveDevNavRoute(pathname) {
  const path = normalizeDevPath(pathname);
  const group = DEV_NAV_GROUPS.find((entry) => entry.matches(path)) ?? null;
  const activeItem = group?.items.find((item) => normalizeDevPath(item.href) === path) ?? null;
  return { path, group, activeItem };
}

function renderBreadcrumbs(group, activeItem) {
  const groupLabel = group?.label ?? 'Tools';
  if (!activeItem) {
    return `<span class="current-page">${groupLabel}</span>`;
  }
  return `<a class="group-crumb" href="${group.href}">${groupLabel}</a>
      <span class="divider">/</span>
      <span class="current-page">${activeItem.label}</span>`;
}

export function renderDevNav() {
  const { path, group, activeItem } = resolveDevNavRoute(location.pathname);

  const wrapper = document.createElement('div');
  wrapper.className = 'global-tool-wrapper';

  const nav = document.createElement('nav');
  nav.className = 'global-tool-nav';
  nav.setAttribute('aria-label', 'Developer tools');

  const linksHtml = DEV_NAV_GROUPS.map((entry) => {
    const active = group?.id === entry.id;
    const ariaCurrent = active
      ? ` aria-current="${activeItem && normalizeDevPath(entry.href) !== path ? 'true' : 'page'}"`
      : '';
    return `<a href="${entry.href}"${active ? ' class="active"' : ''}${ariaCurrent}>${entry.label}</a>`;
  }).join('\n      ');

  nav.innerHTML = `
    <div class="brand-breadcrumbs">
      <a href="/" data-tip="Back to Game">LAST EXIT</a>
      <span class="divider">/</span>
      ${renderBreadcrumbs(group, activeItem)}
    </div>
    <div class="links">
      ${linksHtml}
    </div>
    <div class="utility-links">
      <!-- Licences of the vendor code these tools load (#551), in the shared notices modal. -->
      <a href="${NOTICES_URL}" target="_blank" rel="noopener" data-notices>Notices</a>
    </div>
  `;
  wrapper.appendChild(nav);

  if (group && group.items.length > 0) {
    const subNav = document.createElement('nav');
    subNav.className = 'app-nav';
    subNav.setAttribute('aria-label', `${group.label} pages`);

    subNav.innerHTML = group.items
      .map((item) => {
        const active = normalizeDevPath(item.href) === path;
        const ariaCurrent = active ? ' aria-current="page"' : '';
        return `<a href="${item.href}" class="sub-tab${active ? ' active' : ''}"${ariaCurrent}>${item.label}</a>`;
      })
      .join('');
    wrapper.appendChild(subNav);
  }

  const insert = () => document.body.insertBefore(wrapper, document.body.firstChild);
  if (document.body) insert();
  else document.addEventListener('DOMContentLoaded', insert);
}

if (typeof document !== 'undefined') {
  renderDevNav();
  // One binding serves every notices link on a dev page, the overview's included.
  bindNotices();
  bindTooltips();
  globalThis.lucide?.createIcons();
}
