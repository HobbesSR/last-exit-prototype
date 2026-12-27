import assert from 'node:assert/strict';
import { stateFragment } from '../../map/tools/tool-state.ts';

export async function assertLabStateRoundTrip(page, browser, base, path) {
  const input = await page.evaluate(async () => {
    await globalThis.devLab.ready;
    return { ...globalThis.devLab.getState(), futureField: { retained: true } };
  });
  const witness = await browser.newPage();
  try {
    // Some labs fetch the server's experiments before installing devLab and its ready promise.
    await witness.goto(`${base}${path}`);
    await witness.waitForFunction(() => Boolean(globalThis.devLab));
    const state = await witness.evaluate(async value => {
      await globalThis.devLab.ready;
      await globalThis.devLab.setState(value);
      if (!globalThis.devLab.describe() || !(await globalThis.devLab.capture()).startsWith('data:image/png')) {
        throw new Error('Missing preview');
      }
      return globalThis.devLab.getState();
    }, input);
    assert.deepEqual(state.futureField, input.futureField);
    await witness.goto('about:blank');
    await witness.goto(`${base}${path}${await stateFragment(state)}`);
    await witness.waitForFunction(() => Boolean(globalThis.devLab));
    const reopened = await witness.evaluate(async () => {
      await globalThis.devLab.ready;
      if (!globalThis.devLab.describe() || !(await globalThis.devLab.capture()).startsWith('data:image/png')) throw new Error('Missing preview');
      return globalThis.devLab.getState();
    });
    assert.deepEqual(reopened, state);
  } finally { await witness.close(); }
}
