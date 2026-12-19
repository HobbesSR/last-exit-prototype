// Prints the section a documentation link names, so a route such as 31's Read first column can be loaded
// without reading the whole file: `npm run docs:section -- 22.2#live-map-assembly`. A target is a document
// number or a path, then `#` and the fragment a link would use; with no fragment the whole file prints.
// Fragments resolve exactly as tools/check-doc-links.mjs resolves them (GitHub's heading slugs).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { section } from './check-doc-links.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The file a target names: `22.2` is docs/22.2-*.md; anything else is a path from the repository root. */
export function resolveDoc(name, base = root) {
  if (/^\d+(\.\d+)*$/.test(name)) {
    const docs = path.join(base, 'docs');
    const match = readdirSync(docs).find((f) => f.startsWith(`${name}-`) && f.endsWith('.md'));
    return match ? path.join(docs, match) : null;
  }
  if (!name) return null;
  const file = path.resolve(base, name);
  return existsSync(file) && statSync(file).isFile() ? file : null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const targets = process.argv.slice(2);
  if (!targets.length) {
    console.error('usage: npm run docs:section -- <number or path>[#fragment] ...');
    process.exit(2);
  }
  let failed = false;
  for (const target of targets) {
    const [name, ...rest] = target.split('#');
    const fragment = rest.join('#');
    const file = resolveDoc(name);
    if (!file) { console.error(`${target}: no such document`); failed = true; continue; }
    const text = readFileSync(file, 'utf8');
    const out = fragment ? section(text, fragment) : text.trimEnd();
    if (out === null) { console.error(`${target}: no heading or anchor named #${fragment}`); failed = true; continue; }
    if (targets.length > 1) process.stdout.write(`==> ${path.relative(root, file).replaceAll('\\', '/')}${fragment ? `#${fragment}` : ''}\n`);
    process.stdout.write(out + '\n');
  }
  process.exit(failed ? 1 : 0);
}
