// Canvas accepts resolved CSS colours (including color-mix), but not var().
// Read once per token, outside the hot path on subsequent frames. These are
// page-wide constants, independent of the currently selected arena palette.
const tokens = new Map();

/** @param {string} name @returns {string} */
export function chrome(name) {
  if (!tokens.has(name)) {
    const value = getComputedStyle(document.documentElement).getPropertyValue('--ui-' + name).trim();
    if (!value) throw new Error('Missing interface token --ui-' + name);
    tokens.set(name, value);
  }
  return tokens.get(name);
}
