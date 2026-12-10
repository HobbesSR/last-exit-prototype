/**
 * Polls `condition` (sync or async) until it returns a truthy value, and returns that value; throws naming `what`
 * once `timeoutMs` passes, so a wait that never ends fails where it waited rather than at a later assertion.
 */
export async function until(condition, what, { timeoutMs = 10_000, pollMs = 15 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await condition();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}`);
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}
