// The open-source notices modal (#1778): every page's notices link opens the licence text in a dialog
// over the page, with a link that opens it in a new tab. Styled by base.css's `ui-` classes.

/** Where the server serves THIRD-PARTY-NOTICES.txt; tests hold it equal to server/shared-assets.js's. */
export const NOTICES_URL = '/third-party-notices.txt';

const CLOSE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

let dialog = null;
let loaded = null;

function build() {
  dialog = document.createElement('dialog');
  dialog.className = 'ui-dialog ui-notices';
  dialog.setAttribute('aria-labelledby', 'ui-notices-title');
  dialog.innerHTML = `
    <div class="ui-dialog-heading">
      <div><span class="ui-eyebrow">Licences</span><h2 id="ui-notices-title">Open-source notices</h2></div>
      <button type="button" class="ui-icon-button" data-close aria-label="Close">${CLOSE_ICON}</button>
    </div>
    <pre class="ui-notices-text" tabindex="0">Loading…</pre>
    <div class="ui-dialog-actions">
      <a class="ui-button" href="${NOTICES_URL}" target="_blank" rel="noopener">Open in new tab</a>
      <button type="button" class="ui-button is-primary" data-close>Close</button>
    </div>`;
  for (const button of dialog.querySelectorAll('[data-close]')) button.addEventListener('click', () => dialog.close());
  // A click on the backdrop lands on the dialog itself, outside its content box.
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
  document.body.append(dialog);
}

function load() {
  const text = dialog.querySelector('.ui-notices-text');
  loaded ??= fetch(NOTICES_URL)
    .then(response => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.text(); })
    .then(body => { text.textContent = body; })
    .catch(error => { loaded = null; text.textContent = `The notices could not be loaded (${error.message}). Use "Open in new tab".`; });
}

/** Shows the notices modal over whatever is open, dialogs included. */
export function openNotices() {
  if (!dialog) build();
  load();
  if (!dialog.open) dialog.showModal();
}

/**
 * Sends plain clicks on any `a[data-notices]` under `root` to the modal. The link keeps its href and
 * `target="_blank"`, so a modified or middle click still opens the text in a new tab.
 */
export function bindNotices(root = document) {
  root.addEventListener('click', event => {
    const link = event.target.closest?.('a[data-notices]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openNotices();
  });
}
