import { writeFile } from 'node:fs/promises';
import { toolOutput } from './tool-output.mts';

/** For tools whose canonical diagram is the lab canvas, use the browser's own state reader and capture. */
async function labPng(link: string): Promise<Uint8Array> {
  // @ts-expect-error The shared browser harness is plain JavaScript.
  const { serveDevWithBrowser, collectBrowserErrors } = await import('../tests/helpers/browser.js');
  const { pathname, hash } = new URL(link);
  const session = await serveDevWithBrowser({ edge: false });
  try {
    const page = await session.browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors: string[] = [];
    collectBrowserErrors(page, errors);
    await page.goto(session.base + pathname + hash);
    const data = await page.evaluate(async () => {
      const { devLab } = globalThis as typeof globalThis & { devLab: { ready: Promise<void>; capture(): string | Promise<string> } };
      await devLab.ready;
      return devLab.capture();
    });
    if (errors.length) throw new Error(errors.join('\n'));
    const prefix = 'data:image/png;base64,';
    if (!data.startsWith(prefix)) throw new Error('The lab has no drawable preview for this state');
    return Buffer.from(data.slice(prefix.length), 'base64');
  } finally {
    await session.close();
  }
}

export async function labOutput<T extends { link: string }>(result: T, args: Record<string, unknown>) {
  const png = args.picture === true ? await labPng(result.link) : null;
  const value = await toolOutput(result, args.out);
  return png ? { images: [png], value } : value;
}

/** The CLI writes the same PNG the MCP transport would include inline. */
export async function saveLabPreview(result: { images: Uint8Array[]; value: unknown }, file: string) {
  await writeFile(file, result.images[0]!);
  return result.value;
}
