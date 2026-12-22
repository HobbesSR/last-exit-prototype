import { stateFragment, stateFromFragment, validateLabState } from '/map/tools/tool-state.ts';
import { downloadJson } from '../interface/download.js';

const painted = () => new Promise(resolve => requestAnimationFrame(() => resolve()));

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
    const message = document.querySelector('#lab-message');
    if (message) message.textContent = error.message;
    const button = document.querySelector('#lab-share');
    if (button) {
      button.dataset.tip = error.message;
      button.classList.add('lab-error');
      button.textContent = 'State error';
    }
  }
  // Imports are serialized. A failed request rejects its caller without
  // poisoning the next request or silently replacing an unsupported link.
  function schedule(operation) {
    ready = ready.catch(() => {}).then(operation).then(painted);
    ready.catch(report);
    return ready;
  }
  async function apply(value) {
    const state = validateLabState(structuredClone(value));
    if (!accepts.includes(state.tool)) throw new Error(`Expected ${accepts.join(' or ')} state, received ${state.tool}`);
    await adapter.setState(state);
    await adapter.settled?.();
    retained = state;
    const button = document.querySelector('#lab-share');
    if (button) {
      button.textContent = 'Share';
      button.classList.remove('lab-error');
      delete button.dataset.tip;
    }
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
  globalThis.devLab = Object.freeze(handle);
  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#state=')) return;
    schedule(async () => apply(await (adapter.fromFragment ?? stateFromFragment)(location.hash)));
  });
  const mount = () => addSharing(handle, report);
  if (document.readyState === 'loading' || !document.querySelector('.global-tool-nav')) {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else mount();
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

function addSharing(handle, report) {
  const host = document.querySelector('.global-tool-nav .utility-links');
  if (!host) return;
  const share = document.createElement('button');
  share.id = 'lab-share';
  share.type = 'button';
  share.className = 'ui-button';
  share.textContent = 'Share';
  host.prepend(share);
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
  const stateText = () => JSON.stringify(handle.getState(), null, 2);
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
    try {
      await handle.setState(JSON.parse(await chosen.text()));
      dialog.close();
    } catch (error) { report(error); }
  };
  find('[data-save]').onclick = () => {
    try { downloadJson(handle.tool + '-state.json', handle.getState(), 2); }
    catch (error) { message.textContent = error.message; }
  };
  async function copy(link) {
    try {
      if (link) {
        const url = new URL(location.href);
        url.hash = await stateFragment(handle.getState());
        history.replaceState(null, '', url);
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
