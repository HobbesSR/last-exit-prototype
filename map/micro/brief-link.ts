import type { RegionBrief } from './types.ts';

/**
 * How the Map Lab hands a region's brief to the micro tools (20.5): in a page URL's
 * fragment, `#brief=` and the brief's JSON, deflated and base64url-encoded. A fragment
 * never reaches a server, works across the two dev servers' origins, and keeps a large
 * region's link short enough to share; a `block` brief's 60 KB of JSON becomes a few KB.
 * The same packing carries a lab's state document as `#state=` (22.8 rule 3).
 */
const KEY = 'brief';

/** The fragment, with its `#`, that carries `brief`. */
export const briefFragment = (brief: RegionBrief): Promise<string> => jsonFragment(KEY, brief);

/** The brief a fragment carries, or null when it carries none. A malformed one throws. */
export const briefFromFragment = (fragment: string): Promise<RegionBrief | null> =>
  jsonFromFragment(KEY, fragment) as Promise<RegionBrief | null>;

/** The fragment, with its `#`, that carries `value` as JSON under `key`: `#key=` and the packed text. */
export async function jsonFragment(key: string, value: unknown): Promise<string> {
  const packed = await piped(new TextEncoder().encode(JSON.stringify(value)), new CompressionStream('deflate-raw'));
  let text = '';
  for (const byte of packed) text += String.fromCharCode(byte);
  return `#${key}=${btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

/** The JSON value a fragment carries under `key`, or null when it carries none. A malformed one throws. */
export async function jsonFromFragment(key: string, fragment: string): Promise<unknown> {
  const at = fragment.replace(/^#/, '');
  if (!at.startsWith(`${key}=`)) return null;
  const text = atob(at.slice(key.length + 1).replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(text, char => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(await piped(bytes, new DecompressionStream('deflate-raw'))));
}

async function piped(bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const stream = new Blob([bytes]).stream().pipeThrough(through);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
