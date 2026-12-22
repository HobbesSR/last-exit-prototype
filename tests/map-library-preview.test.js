import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHAIN_LIBRARY } from '../map/tools/core.ts';
import { libraryState, readLibraryState, libraryPreview, libraryFragment, tilePreview, setPieceSlots } from '../map/tools/library-preview.ts';
import { libraryPicture } from '../map/tools/library-picture.ts';
import { pictureSvg, picturePng } from '../map/tools/picture.ts';
import { jsonFromFragment } from '../map/micro/brief-link.ts';
import { run } from './helpers/map-tool.js';

const tile = { id: 'preview-tile', defaultCellClass: 'open', cells: ['...hhh', '...hhh', '...hhh', '...hhh', '...hhh', '...hhh'], legend: { h: 'hut' }, orientations: [0, 90], segments: { 'v:3,2': { passability: 'passable' }, 'h:0,1': { passability: 'any' }, 'v:1,1': { passability: 'passable' } } };
const draft = () => ({ ...structuredClone(CHAIN_LIBRARY), tiles: [structuredClone(tile)], tileSets: [{ id: 'set', members: [tile.id] }], setPieces: [{ id: 'piece', tiles: [{ dx: -1, dy: 2, tileSetId: 'set', orientation: 90 }] }], setPieceClasses: [] });

test('library state preserves draft and unknown fields with checked tool, version and selection', async () => {
  const state = { ...libraryState(draft()), future: { retained: true } };
  assert.deepEqual(readLibraryState(state), state);
  assert.deepEqual(await jsonFromFragment('state', await libraryFragment(state)), state);
  assert.throws(() => readLibraryState({ ...state, version: 2 }), /unsupported library state version/);
  assert.throws(() => readLibraryState({ ...state, tool: 'map' }), /tool/);
  assert.throws(() => readLibraryState({ ...state, selectedId: 'missing' }), /unknown library entry/);
  state.library.tiles[0].weight = -1;
  assert.match(libraryPreview(state).entries[0].issues.join(' '), /weight/);
});

test('tile derivation and oriented set-piece blueprint expose the tab data deterministically', () => {
  const preview = tilePreview(tile);
  assert.equal(preview.portals.length, 1);
  assert.equal(preview.warnings.length, 2);
  const state = libraryState(draft());
  assert.deepEqual(libraryPreview(state).entries[0].portals, preview.portals);
  assert.equal(libraryPreview(state).entries[0].grid.length, 6);
  for (const section of ['tiles', 'setPieces']) {
    const selection = libraryState(draft(), { section });
    assert.equal(pictureSvg(libraryPicture(selection)), pictureSvg(libraryPicture(selection)));
    assert.deepEqual(picturePng(libraryPicture(selection)), picturePng(libraryPicture(selection)));
  }
  const slots = setPieceSlots(draft(), 'piece');
  assert.equal(slots[0].memberId, tile.id);
  assert.equal(slots[0].cells[0], 'open');
  assert.equal(slots[0].cells[35], 'hut');
  const invalid = draft();
  invalid.setPieces[0].tiles[0].orientation = 1e300;
  assert.doesNotThrow(() => setPieceSlots(invalid, 'piece'));
  invalid.setPieces[0].tiles[0].tileSetId = 'missing';
  const invalidPreview = libraryPreview(libraryState(invalid, { section: 'setPieces' }));
  assert.match(invalidPreview.entries[0].issues.join(' '), /slot/);
  assert.deepEqual(invalidPreview.entries[0].slots[0].cells, []);
});

test('library CLI and MCP preview agree with core and return deterministic inline tile and set-piece PNGs', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'library-preview-'));
  try {
    const state = libraryState(draft());
    const file = path.join(dir, 'state.json');
    writeFileSync(file, JSON.stringify(state));
    const svg = path.join(dir, 'tile.svg');
    const cli = await run('map/tools/cli.mts', ['library_preview', '--state', file, '--svg', svg, '--include-state', 'true']);
    assert.equal(cli.code, 0, cli.err);
    const value = JSON.parse(cli.out);
    const { link, state: returned, ...preview } = value;
    assert.deepEqual(preview, libraryPreview(state));
    assert.deepEqual(returned, state);
    assert.deepEqual(await jsonFromFragment('state', new URL(link).hash), state);
    assert.equal(readFileSync(svg, 'utf8'), pictureSvg(libraryPicture(state)));
    const piece = libraryState(draft(), { section: 'setPieces' });
    const requests = [state, piece].map((state, i) => ({
      jsonrpc: '2.0', id: i + 1, method: 'tools/call',
      params: { name: 'library_preview', arguments: { state, picture: true, ...(i ? { includeState: true } : {}) } },
    }));
    const mcp = await run('map/tools/mcp.mts', [], requests.map(r => JSON.stringify(r)).join('\n') + '\n');
    assert.equal(mcp.code, 0, mcp.err);
    const replies = mcp.out.trim().split('\n').map(JSON.parse);
    for (const [i, selection] of [state, piece].entries()) {
      const result = replies[i].result;
      assert.equal(result.isError, undefined, JSON.stringify(result));
      const text = JSON.parse(result.content[0].text);
      assert.deepEqual(text.entries, libraryPreview(selection).entries);
      assert.deepEqual(text.state, i ? selection : undefined);
      assert.deepEqual(await jsonFromFragment('state', new URL(text.link).hash), selection);
      assert.equal(result.content[1].mimeType, 'image/png');
      assert.deepEqual(Buffer.from(result.content[1].data, 'base64'), Buffer.from(picturePng(libraryPicture(selection))));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
