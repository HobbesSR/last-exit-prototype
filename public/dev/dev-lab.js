import { stateFragment, stateFromFragment, validateLabState } from '/map/tools/tool-state.ts';
import { downloadJson } from '../interface/download.js';

const painted = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
let activeLab;

function showShareStatus(error) {
  const button = document.querySelector('#lab-share');
  if (!button) return;
  button.textContent = error ? 'State error' : 'Share';
  button.classList.toggle('lab-error', !!error);
  if (error) button.dataset.tip = error;
  else delete button.dataset.tip;
}

/** Register after the lab has wired its controls. An adapter reads live inputs
 * and routes imports through the same operation as a change made by hand. */
export function installDevLab(adapter) {
  let retained = {};
  let ready = Promise.resolve();
  const accepts = adapter.tools ?? [adapter.tool];
  function getState() {
    const state = adapter.getState();
    const extra = !adapter.ownsState && retained.tool === state.tool ? retained : {};
    // Match the JSON a file or link carries, including omitted optional inputs.
    return JSON.parse(JSON.stringify({ ...extra, ...state }));
  }
  function report(error) {
    adapter.report?.(error.message);
    lab.error = error.message;
    if (activeLab !== lab) return;
    showShareStatus(lab.error);
    const message = document.querySelector('#lab-message');
    if (message) message.textContent = error.message;
  }
  // Imports are serialized. A failed request rejects its caller without
  // poisoning the next request or silently replacing an unsupported link.
  function schedule(operation) {
    const request = ready.catch(() => {}).then(operation).then(painted);
    // Declining to replace a draft leaves the current view usable.
    ready = request.catch(error => {
      if (error.name !== 'AbortError') throw error;
    });
    ready.catch(report);
    return request;
  }
  async function apply(value) {
    const state = validateLabState(structuredClone(value));
    if (!accepts.includes(state.tool)) throw new Error(`Expected ${accepts.join(' or ')} state, received ${state.tool}`);
    await adapter.setState(state);
    await adapter.settled?.();
    retained = state;
    lab.error = '';
    if (activeLab === lab) showShareStatus('');
  }
  const handle = {
    get tool() { return adapter.tool; },
    version: 1,
    get ready() { return adapter.settled ? ready.then(adapter.settled) : ready; },
    getState,
    setState: state => schedule(() => apply(state)),
    describe: () => structuredClone(adapter.describe()),
  };
  if (adapter.capture) handle.capture = options => adapter.capture(options);
  const lab = { handle: Object.freeze(handle), report, error: '' };
  function activate() {
    activeLab = lab;
    globalThis.devLab = lab.handle;
    showShareStatus(lab.error);
    adapter.activate?.();
  }
  // Micro Map keeps its workspaces alive. Each one owns its state and errors,
  // while the single Share button and the public handle follow the visible tool.
  document.querySelector('main')?.addEventListener('labshow', activate);
  activate();
  window.addEventListener('hashchange', event => {
    if (activeLab !== lab || !location.hash.startsWith('#state=')) return;
    if (event.oldURL && new URL(event.oldURL).pathname !== location.pathname) return;
    // A visited tab may have newer edits than its last shared link. Fresh
    // links and page loads still go through the full import path.
    if (adapter.restoreHistoryTab?.()) return;
    const hash = location.hash;
    schedule(async () => {
      const state = await (adapter.fromFragment ?? stateFromFragment)(hash);
      // Back can leave the link while the import is queued or decompressing.
      if (activeLab === lab && location.hash === hash) await apply(state);
    });
  });
  if (document.readyState === 'loading' || !document.querySelector('.global-tool-nav')) {
    document.addEventListener('DOMContentLoaded', addSharing, { once: true });
  } else addSharing();
  schedule(async () => {
    const state = await (adapter.fromFragment ?? stateFromFragment)(location.hash);
    if (state) await apply(state);
    else {
      await adapter.start?.();
      await adapter.settled?.();
    }
  });
  return handle;
}

function addSharing() {
  const host = document.querySelector('.global-tool-nav .utility-links');
  if (!host || host.querySelector('#lab-share')) return;
  const share = document.createElement('button');
  share.id = 'lab-share';
  share.type = 'button';
  share.className = 'ui-button';
  host.prepend(share);
  showShareStatus(activeLab.error);
  const dialog = document.createElement('dialog');
  dialog.className = 'ui-dialog lab-share-dialog';
  dialog.setAttribute('aria-labelledby', 'lab-share-title');
  dialog.innerHTML = `
    <div class="ui-dialog-heading">
      <h2 id="lab-share-title">Share this view</h2>
      <button type="button" class="ui-button" data-close>Close</button>
    </div>
    <textarea class="ui-document-text" aria-label="Lab state or link" readonly rows="8"></textarea>
    <p role="status" id="lab-message"></p>
    <div class="ui-dialog-actions">
      <button type="button" class="ui-button" data-import>Import state</button>
      <input type="file" accept=".json,application/json" hidden>
      <button type="button" class="ui-button" data-save>Save state</button>
      <button type="button" class="ui-button" data-copy>Copy state</button>
      <button type="button" class="ui-button is-primary" data-link>Copy link</button>
    </div>`;
  document.body.append(dialog);
  const find = selector => dialog.querySelector(selector);
  const output = find('textarea'), message = find('#lab-message'), file = find('input');
  const stateText = () => JSON.stringify(activeLab.handle.getState(), null, 2);
  share.onclick = () => {
    dialog.showModal();
    output.value = '';
    try {
      output.value = stateText();
      message.textContent = share.dataset.tip ?? 'A link includes the inputs for this view.';
    } catch (error) { message.textContent = error.message; }
  };
  find('[data-close]').onclick = () => dialog.close();
  find('[data-import]').onclick = () => file.click();
  file.onchange = async () => {
    const [chosen] = file.files;
    file.value = '';
    if (!chosen) return;
    const lab = activeLab;
    try {
      const text = await chosen.text();
      if (!dialog.open || activeLab !== lab) return;
      await lab.handle.setState(JSON.parse(text));
      if (activeLab === lab) dialog.close();
    } catch (error) {
      if (error.name !== 'AbortError') lab.report(error);
    }
  };
  find('[data-save]').onclick = () => {
    const { handle } = activeLab;
    try { downloadJson(handle.tool + '-state.json', handle.getState(), 2); }
    catch (error) { message.textContent = error.message; }
  };
  async function copy(link) {
    const lab = activeLab;
    try {
      if (link) {
        const url = new URL(location.href);
        url.hash = await stateFragment(lab.handle.getState());
        if (!dialog.open || activeLab !== lab) return;
        history.replaceState(history.state, '', url);
        output.value = url.href;
      } else output.value = stateText();
      output.select();
      try {
        await navigator.clipboard.writeText(output.value);
        message.textContent = link ? 'Link copied.' : 'State copied.';
      } catch {
        message.textContent = 'Copy the selected text to share this view.';
      }
    } catch (error) { message.textContent = error.message; }
  }
  find('[data-link]').onclick = () => copy(true);
  find('[data-copy]').onclick = () => copy(false);
}
