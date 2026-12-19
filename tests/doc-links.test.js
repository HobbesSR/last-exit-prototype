import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { anchors, checkLinks, links, section, slug } from '../tools/check-doc-links.mjs';
import { resolveDoc } from '../tools/doc-section.mjs';

test('a fragment names the text from its heading to the next heading at its level or above', () => {
  const text = [
    '# Doc', '', 'Intro.', '', '## Rules', '', 'One.', '', '### Detail', '', 'Two.', '',
    '```', '## fenced, not a heading', '```', '', '## Rules', '', 'Repeat.', '', '<a id="landing"></a>', 'Moved.', '', '## Last',
  ].join('\n');
  assert.equal(section(text, 'rules'), '## Rules\n\nOne.\n\n### Detail\n\nTwo.\n\n```\n## fenced, not a heading\n```');
  assert.equal(section(text, 'detail'), '### Detail\n\nTwo.\n\n```\n## fenced, not a heading\n```');
  assert.equal(section(text, 'rules-1'), '## Rules\n\nRepeat.\n\n<a id="landing"></a>\nMoved.');
  assert.equal(section(text, 'landing'), '<a id="landing"></a>\nMoved.');
  assert.equal(section(text, 'last'), '## Last');
  assert.equal(section(text, 'missing'), null);
});

test('docs:section resolves a document number to its file', () => {
  assert.match(resolveDoc('22.2'), /22\.2-map-generation\.md$/);
  assert.equal(resolveDoc('22.99'), null);
  // An empty name (`#foo`) or a directory is no document, not a read error.
  assert.equal(resolveDoc(''), null);
  assert.equal(resolveDoc('docs'), null);
});

test('slugs follow GitHub: punctuation dropped, spaces hyphenated, repeats suffixed', () => {
  assert.equal(slug('A test\'s cost is `part` of the change'), 'a-tests-cost-is-part-of-the-change');
  assert.equal(slug('Round 2: [the link](x.md) & **bold**'), 'round-2-the-link--bold');
  const { headings, ids } = anchors('# Same\n\n## Same ##\n\n```\n# not a heading\n```\n<a id="landing"></a>\n');
  assert.deepEqual([...headings], ['same', 'same-1']);
  assert.deepEqual([...ids], ['landing']);
  // A repeat takes the next free suffix: `Foo-1` after two `Foo` becomes foo-1-1, not a second foo-1.
  assert.deepEqual([...anchors('# Foo\n# Foo\n# Foo-1\n# Foo\n').headings], ['foo', 'foo-1', 'foo-1-1', 'foo-2']);
});

test('links skips code, external URLs and Forgejo site paths, and keeps line numbers', () => {
  const text = [
    '[a](a.md#x) and `[no](code.md)` and [web](https://example.com/x.md)',
    '```',
    '[fenced](fenced.md)',
    '```',
    '[issue](/corey/astra_test/issues/1) [b](<b c.md> "title")',
    '[ref]: r.md#top',
  ].join('\n');
  assert.deepEqual(links(text), [
    { target: 'a.md#x', line: 1 },
    { target: 'b c.md', line: 5 },
    { target: 'r.md#top', line: 6 },
  ]);
});

test('checkLinks reports missing files and fragments with file and line, and treats the archive as its own island', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'doc-links-'));
  try {
    mkdirSync(path.join(dir, 'docs', 'archive', '2026-01-01-old'), { recursive: true });
    writeFileSync(path.join(dir, 'README.md'), '[ok](docs/a.md#top-heading) [bad](docs/missing.md)\n');
    writeFileSync(path.join(dir, 'docs', 'a.md'), '# Top heading\n\n[self](#top-heading) [bad](#nope) [id](b.md#land) [dir](archive/)\n');
    writeFileSync(path.join(dir, 'docs', 'b.md'), '<a id="land"></a>\n');
    writeFileSync(path.join(dir, 'docs', 'archive', '2026-01-01-old', 'README.md'),
      '[active gone](../../gone.md) [internal](x.md) [internal gone](y.md)\n');
    writeFileSync(path.join(dir, 'docs', 'archive', '2026-01-01-old', 'x.md'), 'x\n');
    const found = checkLinks(dir).map((p) => `${p.file}:${p.line} ${p.target}`).sort();
    assert.deepEqual(found, [
      'README.md:1 docs/missing.md',
      'docs/a.md:3 #nope',
      'docs/archive/2026-01-01-old/README.md:1 y.md',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every local link in the real docs resolves', () => {
  const broken = checkLinks().map((p) => `${p.file}:${p.line} ${p.target} (${p.problem})`);
  assert.deepEqual(broken, []);
});
