import { writeFile } from 'node:fs/promises';

/** Keep new text-tool replies small. An explicit file receives the complete JSON document. */
export const MAX_INLINE_BYTES = 1024 * 1024;

export async function toolOutput(value: unknown, out?: unknown, limit = MAX_INLINE_BYTES): Promise<unknown> {
  if (out !== undefined) {
    if (typeof out !== 'string' || !out.trim()) throw new Error('out must be an explicit JSON filename');
    const json = JSON.stringify(value, null, 2) + '\n';
    const bytes = Buffer.byteLength(json);
    await writeFile(out, json);
    return { out, bytes };
  }
  if (Buffer.byteLength(JSON.stringify(value)) > limit) throw new Error('Result is too large to inline. Provide out for the complete JSON.');
  return value;
}
