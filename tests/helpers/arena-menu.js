// Keep this independent of the local server and Playwright. The session benchmark
// can load both from a different checkout, including ones with an inline toolbar.
export async function clickArenaAction(page, name) {
  const action = page.getByRole('button', { name, exact: true });
  const toggle = page.getByRole('button', { name: 'Arena menu', exact: true });
  if (!await action.isVisible() && await toggle.isVisible()) await toggle.click();
  await action.click();
}
