import { DEV_NAV_GROUPS, normalizeDevPath } from './dev-nav.js';
import { renderPageLegends } from '/map/tools/lab/legend.ts';

// Each URL still serves a complete page. In one Micro Map session only the
// active tool lives in the document, so tools can reuse IDs and global styles.
const paths = new Set(DEV_NAV_GROUPS.find(group => group.id === 'micro').items.map(item => item.href));
const bar = document.querySelector('.global-tool-wrapper');
const links = [...bar.querySelectorAll('a')].filter(link => paths.has(link.pathname));
const views = new Map();
const sheets = new Map();

// An import or a delayed redraw may finish while its tool is in a fragment.
// Resolve IDs in that tool's own tree, even if another tab also has a #preview.
export function tabElements() {
  const main = document.querySelector('main');
  return id => main.getRootNode().getElementById(id);
}

function readView(doc, path) {
  const main = doc.querySelector('main');
  const entry = doc.querySelector('script[data-micro-entry]');
  if (!main || !entry) throw new Error('Missing Micro Map workspace');
  return {
    path, main, entry: entry.src, title: doc.title, classes: doc.body.className,
    styles: [...doc.querySelectorAll('link[data-micro-style]')],
    nodes: [main, ...doc.querySelectorAll('body > dialog[id]')],
    fragment: document.createDocumentFragment(),
    mounted: doc === document,
  };
}

function prepareStyle(link) {
  if (!sheets.has(link.href)) {
    const ready = new Promise((resolve, reject) => {
      link.media = 'not all';
      link.onload = () => resolve(link);
      link.onerror = () => {
        link.remove();
        sheets.delete(link.href);
        reject(new Error('Could not load the tool stylesheet'));
      };
      document.querySelector('link[href="/dev/dev-nav.css"]').before(link);
    });
    sheets.set(link.href, ready);
  }
  return sheets.get(link.href);
}

async function loadView(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`);
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  const view = readView(doc, path);
  // Fetch the module without running its DOM setup against the current tab.
  const preload = document.createElement('link');
  preload.rel = 'modulepreload';
  preload.href = view.entry;
  document.head.append(preload);
  view.styles = await Promise.all(view.styles.map(prepareStyle));
  view.fragment.append(...view.nodes);
  return view;
}

function prepare(path) {
  if (!views.has(path)) {
    views.set(path, loadView(path).catch(error => {
      views.delete(path);
      throw error;
    }));
  }
  return views.get(path);
}

let current = readView(document, normalizeDevPath(location.pathname));
views.set(current.path, Promise.resolve(current));
for (const link of current.styles) sheets.set(link.href, link);

function show(view) {
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  current.main.dispatchEvent(new Event('labhide'));
  current.classes = document.body.className;
  current.fragment.append(...current.nodes);
  for (const link of current.styles) link.media = 'not all';

  current = view;
  for (const link of view.styles) link.media = 'all';
  document.title = view.title;
  document.body.className = view.classes;
  document.body.append(view.fragment);
  for (const link of links) {
    const active = link.pathname === view.path;
    link.classList.toggle('active', active);
    link.ariaCurrent = active ? 'page' : null;
  }
  if (view.mounted) view.main.dispatchEvent(new Event('labshow'));
  else {
    renderPageLegends();
    globalThis.lucide?.createIcons();
  }
}

async function mount(view, push) {
  const previous = current;
  const previousUrl = location.href;
  if (push) history.pushState(null, '', view.path);
  show(view);
  if (view.mounted) return;
  const share = bar.querySelector('#lab-share');
  if (share) share.disabled = true;
  try {
    await import(view.entry);
    view.mounted = true;
  } catch (error) {
    show(previous);
    history.replaceState(null, '', previousUrl);
    throw error;
  } finally {
    if (share) share.disabled = false;
  }
}

// Only the last requested tab may take over. Prepare pages independently,
// but finish binding one module's controls before exchanging the DOM again.
let mounting = Promise.resolve();
let request = 0;
export async function openMicroTab(path, push = true) {
  const turn = ++request;
  bar.querySelector('.tab-error')?.remove();
  try {
    const view = await prepare(path);
    await mounting;
    if (turn !== request) return null;
    if (view !== current) {
      const operation = mount(view, push);
      mounting = operation.catch(() => {});
      await operation;
    }
    return turn === request ? globalThis.devLab : null;
  } catch (error) {
    if (turn !== request) return null;
    const message = document.createElement('div');
    message.className = 'tab-error ui-panel';
    message.setAttribute('role', 'alert');
    message.textContent = `Could not open the tab. ${error.message}`;
    bar.append(message);
    return null;
  }
}

for (const link of links) {
  link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void openMicroTab(link.pathname);
  });
}
window.addEventListener('popstate', () => {
  const path = normalizeDevPath(location.pathname);
  if (paths.has(path)) void openMicroTab(path, false);
});

// Warm the small set of other pages after the initial tool is usable. A
// failed speculative fetch is retried when the user actually opens that tab.
window.addEventListener('load', () => {
  for (const path of paths) {
    if (path !== current.path) prepare(path).catch(() => {});
  }
}, { once: true });
