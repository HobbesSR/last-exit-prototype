import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chainMapToBson, chainMapToJson } from '../map/macro/src/chain/saving.ts';
import { withIrregularDistricts, withRegionParams } from '../map/chain.ts';
import { CHAIN_LIBRARY, batch, chainParams, generate, readMap } from '../map/tools/core.ts';
import { picture, picturePng, pictureSvg } from '../map/tools/picture.ts';
import { CONTAINER_COLOURS, NAKED_LOOT, colour, elementPartOutlines, rgb } from '../map/tools/drawing.ts';
import { PREVIEW_EXPERIMENTS, experimentLibrary, experimentParameters, mapLabFragment, mapLabState, mapLabStateFromFragment, stateOf } from '../map/tools/lab-state.ts';
import { regionBuild } from '../map/tools/region-build.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { createArenaServer } from '../server/index.js';
import { run } from './helpers/map-tool.js';
import { listen } from './helpers/listen.js';

/**
 * Step 10a (#144): the CLI and MCP in map/tools/, on the generation chain (51.1) and the game's engines.
 * A playground map keeps the subprocess tests fast; the game map is in tests/slow/map-tools.test.js (#849).
 */
const SMALL = { mode: 'playground', zoneWidth: 2, zoneHeight: 1 };

test('params take the game defaults, and refuse what placement cannot use', () => {
  assert.deepEqual(chainParams({ exits: '3', contestants: 24 }), { ...chainParams(), exitCount: 3, contestantCount: 24 });
  assert.throws(() => chainParams({ mode: 'arena' }), /mode must be game or playground/);
  assert.throws(() => chainParams({ zoneWidth: 2.5 }), /zoneWidth must be a whole number/);
  assert.throws(() => chainParams({ lootChance: 0.1 }), /lootChance is not a map param/);
  assert.throws(() => chainParams({ lootTierStep: 0.1 }), /lootTierStep is not a map param/);
  assert.throws(() => chainParams({ columns: 4 }), /columns is not a map param/);
  assert.throws(() => generate('x', SMALL, { version: 2 }), /invalid library/);
});

// Review 1475 on #1710: a roof without its own cellSize takes stamping's 40-unit default, not the drawing grid's.
test('roof outlines resolve the roof cell size in world units before the drawing grid', () => {
  const roofCell = cellSize => {
    const cells = [];
    elementPartOutlines({ label: 'shed', x: 0, y: 0, template: { w: 80, h: 40, parts: [], roofs: [{ cells: [{ x: 1, y: 0 }], ...(cellSize ? { cellSize } : {}) }] } },
      20, (part, rings) => { if (part === 'roofs') cells.push(...rings); });
    return [cells[0][0].x, cells[0][1].x];
  };
  assert.deepEqual(roofCell(undefined), [2.4, 4.8], 'default 48-unit roof cell x=48..96 on a 20-unit grid');
  assert.deepEqual(roofCell(20), [1, 2], 'a stated 20-unit roof cell x=20..40');
});

test('a batch reports its sample size, and diagnoses on request', () => {
  const report = batch('tools-batch', 2, SMALL, undefined, { diagnose: true });
  assert.equal(report.valid, true, JSON.stringify([report.defective, report.failures]));
  assert.equal(report.generated, 2);
  assert.equal(report.diagnosed, true);
  assert.equal(report.metrics.regions.samples, 2);
  assert.equal(report.metrics.defects.max, 0);
  // A seed placement can't serve is a failure, not a thrown batch.
  const failed = batch('tools-fail', 1, { ...SMALL, mode: 'game' }, CHAIN_LIBRARY);
  assert.equal(failed.valid, false);
  assert.equal(failed.generated, 0);
  assert.match(failed.failures[0].error, /authored for 12 x 6 tile zones/);
  // With no library given, a game size no bundled library is authored for is refused before any map.
  assert.throws(() => batch('tools-fail', 1, { ...SMALL, mode: 'game' }), /no bundled library is authored for 2 x 1 tile zones/);
});

test('a picture draws every builder loot and container site, focuses on a region, and is the same bytes each time', () => {
  // Small playgrounds now supply loose items. Exercise case markers on the same sites.
  const sample = () => {
    const { results } = generate('mcp', SMALL);
    const sites = results.flatMap(result => result.loot);
    assert.ok(sites.length > Object.keys(CONTAINER_COLOURS).length);
    Object.keys(CONTAINER_COLOURS).forEach((kind, index) => { sites[index].kind = kind; });
    return results;
  };
  const results = sample(), sites = results.flatMap(result => result.loot);
  const whole = picture(results), colour = hex => whole.shapes.filter(shape => shape.fill.join() === rgb(hex).join()).length;
  // One fill per container; one dot per naked point and one on each starred case.
  for (const kind of Object.keys(CONTAINER_COLOURS)) assert.equal(colour(CONTAINER_COLOURS[kind]), sites.filter(site => site.kind === kind).length, kind);
  assert.equal(colour(NAKED_LOOT), sites.filter(site => site.kind === undefined || site.kind === 'starred-case').length);
  assert.ok(sites.some(site => site.kind === undefined) && sites.some(site => site.kind !== undefined), 'the map exercises both kinds of site');
  assert.equal(Object.values(whole.summary.loot).reduce((a, b) => a + b, 0), sites.length);
  const png = picturePng(whole);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.deepEqual(png, picturePng(picture(sample())));
  assert.match(pictureSvg(whole), /^<svg [^>]*width="\d+" height="\d+"/);
  // A focused picture summarizes that region alone, in a frame around it.
  const focus = results.find(result => result.loot.length), focused = picture(results, { region: focus.brief.id });
  assert.equal(focused.summary.region, focus.brief.id);
  assert.equal(Object.values(focused.summary.loot).reduce((a, b) => a + b, 0), focus.loot.length);
  assert.equal(focused.summary.elements, focus.elements.length);
  assert.ok(focused.width * focused.height < whole.width * whole.height * (focused.scale / whole.scale) ** 2);
  assert.throws(() => picture(results, { region: 'nowhere' }), /no region nowhere/);
  assert.equal(focused.summary.regions, 1);
});

test('a focused picture keeps a neighbour that crosses the frame with every corner outside it', () => {
  const region = (id, cells) => ({ version: 'region-2', brief: { id, seed: 1, type: 'open', cellSize: 24, cells, zones: [], portals: [] }, elements: [], coreElements: [], loot: [], manifest: {} });
  const cells = (x0, y0, x1, y1) => Array.from({ length: (x1 - x0) * (y1 - y0) }, (_, i) => ({ x: x0 + i % (x1 - x0), y: y0 + Math.floor(i / (x1 - x0)) }));
  // The neighbour is one row from x=0 to x=20; the frame around the 3 x 3 focus spans x=5 to x=16.
  const focused = picture([region('focus', cells(9, 1, 12, 4)), region('row', cells(0, 0, 21, 1))], { region: 'focus' });
  assert.equal(focused.origin.x, 5);
  const fills = focused.shapes.map(shape => shape.fill.join());
  assert.ok(fills.includes(colour('row').join()), 'the neighbour is tinted');
  assert.equal(focused.shapes.filter(shape => shape.alpha < 1).length, 1, 'and dimmed');
  assert.equal(focused.summary.regions, 1);
});

test('a Map Lab state round-trips through its link, keeps what it does not know, and refuses what it cannot open', async () => {
  const state = { ...stateOf('lab', SMALL, { skeleton: 'wilson' }, { region: 'park@0,0' }), later: { kept: true } };
  assert.deepEqual(state.experiments, { skeleton: 'wilson', skeletonExtraOpen: 0.15 }, "a skeleton takes the lab's default share");
  // An older link's lane-ends toggle and checkpoint preview were adopted or retired by #1656, so they are dropped.
  const older = mapLabState({ ...state, experiments: { ...state.experiments, checkpointEnds: true }, preview: 'crossing' });
  assert.deepEqual(older, state);
  const extended = { ...state, experiments: { ...state.experiments, futureToggle: { enabled: true } } };
  assert.deepEqual(await mapLabStateFromFragment(await mapLabFragment(extended)), extended);
  assert.deepEqual(await mapLabStateFromFragment(await mapLabFragment(state)), state);
  const previewed = stateOf('lab', SMALL, { districtLayout: 'irregular', lootProfile: 'search' });
  assert.deepEqual(await mapLabStateFromFragment(await mapLabFragment(previewed)), previewed);
  assert.equal(await mapLabStateFromFragment('#brief=abc'), null);
  assert.throws(() => mapLabState({ ...state, version: 2 }), /reads state version 1, not 2/);
  assert.throws(() => mapLabState({ ...state, tool: 'art' }), /has tool "map"/);
  assert.throws(() => stateOf('lab', {}, { lanes: true }), /unknown experiment lanes/);
  assert.throws(() => stateOf('lab', {}, { skeletonExtraOpen: 0.3 }), /goes with a skeleton/);
  assert.deepEqual(stateOf('lab', {}, { shipyardFences: 'all' }).experiments, {}, 'fencing every hint is the default');
  assert.throws(() => stateOf('lab', {}, { shipyardFences: 'weak' }), /must be all or strong/);
  const fenced = experimentLibrary(CHAIN_LIBRARY, { shipyardFences: 'strong' });
  assert.equal(fenced.cellClasses.shipyard.params.shipyardFences, 'strong');
  assert.equal(CHAIN_LIBRARY.cellClasses.shipyard.params?.shipyardFences, undefined, 'the bundled library is untouched');
  assert.deepEqual(stateOf('lab', {}, { plantLayout: 'yard' }).experiments, {}, 'the machinery yard is the default');
  assert.throws(() => stateOf('lab', {}, { plantLayout: 'maze' }), /must be yard or works/);
  assert.equal(experimentLibrary(CHAIN_LIBRARY, { plantLayout: 'works' }).cellClasses.plant.params.plantLayout, 'works');
  assert.deepEqual(stateOf('lab', {}, { spareGround: 'open' }).experiments, {}, 'open ground is the default');
  assert.deepEqual(stateOf('lab', {}, { depotLayout: 'yard' }).experiments, {}, 'the crate yard is the default');
  assert.throws(() => stateOf('lab', {}, { depotLayout: 'maze' }), /must be yard or compound/);
  assert.equal(experimentLibrary(CHAIN_LIBRARY, { depotLayout: 'compound' }).cellClasses.depot.params.depotLayout, 'compound');
  assert.deepEqual(stateOf('lab', {}, { hallLayout: 'pillars', vehicles: 'small' }).experiments, {}, 'the pillars and the small car are the default');
  assert.throws(() => stateOf('lab', {}, { hallLayout: 'maze' }), /must be pillars or car-park/);
  assert.deepEqual(stateOf('lab', {}, { compoundLayout: 'ring' }).experiments, {}, 'the ring is the default');
  assert.throws(() => stateOf('lab', {}, { compoundLayout: 'maze' }), /must be ring or complex/);
  assert.equal(experimentLibrary(CHAIN_LIBRARY, { compoundLayout: 'complex' }).cellClasses.compound.params.compoundLayout, 'complex');
  assert.deepEqual(stateOf('lab', {}, { ruinsLayout: 'shells' }).experiments, {}, 'the roofless shells are the default');
  assert.throws(() => stateOf('lab', {}, { ruinsLayout: 'maze' }), /must be shells or demolished/);
  const wrecked = experimentLibrary(CHAIN_LIBRARY, { ruinsLayout: 'demolished' }).cellClasses;
  assert.deepEqual([wrecked.ruins.params.ruinsLayout, wrecked.block.params.ruinsLayout], ['demolished', 'demolished']);
  assert.deepEqual(stateOf('lab', {}, { blockLayout: 'lots' }).experiments, {}, 'lots of other types are the default');
  assert.throws(() => stateOf('lab', {}, { blockLayout: 'maze' }), /must be lots or city/);
  assert.equal(experimentLibrary(CHAIN_LIBRARY, { blockLayout: 'city' }).cellClasses.block.params.blockLayout, 'city');
  assert.deepEqual(stateOf('lab', {}, { districtLayout: 'regular', lootProfile: 'standard' }).experiments, {}, 'regular districts and standard loot are the defaults');
  assert.throws(() => stateOf('lab', {}, { districtLayout: 'maze' }), /must be regular or irregular/);
  assert.throws(() => stateOf('lab', {}, { lootProfile: 'rich' }), /must be standard or search/);
  assert.deepEqual(experimentLibrary(CHAIN_LIBRARY, { districtLayout: 'irregular' }), withIrregularDistricts(CHAIN_LIBRARY));
  assert.deepEqual(experimentLibrary(CHAIN_LIBRARY, { districtLayout: 'irregular', lootProfile: 'search' }),
    withRegionParams(withIrregularDistricts(CHAIN_LIBRARY), { lootProfile: 'search' }), 'loot profile is applied after district layout');
  assert.deepEqual(stateOf('lab', {}, { rubbleSkins: 'boulder' }).experiments, {}, 'the plain boulder is the default');
  assert.throws(() => stateOf('lab', {}, { rubbleSkins: 'marble' }), /must be boulder, mixed, slab, brick, earth, waste/);
  const skinned = experimentLibrary(CHAIN_LIBRARY, { rubbleSkins: 'mixed' }).cellClasses;
  assert.deepEqual([skinned.rubble, skinned.ruins, skinned.block, skinned.shipyard].map(c => c.params?.rubbleSkins), ['mixed', 'mixed', 'mixed', undefined]);
  assert.throws(() => stateOf('lab', {}, { vehicles: 'huge' }), /must be small or full/);
  const parked = experimentLibrary(CHAIN_LIBRARY, { hallLayout: 'car-park', vehicles: 'full' }).cellClasses;
  assert.equal(parked.hall.params.hallLayout, 'car-park');
  assert.equal(parked.junkyard.params.vehicles, 'full');
  assert.throws(() => stateOf('lab', {}, { spareGround: 'lawn' }), /must be open or laydown/);
  assert.equal(experimentLibrary(CHAIN_LIBRARY, { spareGround: 'laydown' }).cellClasses.depot.params.spareGround, 'laydown');
  // The toggles are the World tab's: a stated "off" clears a library's own skeleton.
  const toggled = experimentLibrary({ ...CHAIN_LIBRARY, connectivitySkeleton: true }, { skeleton: 'prim', skeletonExtraOpen: 0.3 });
  assert.deepEqual(toggled.connectivitySkeleton, { algorithm: 'prim', extraOpenShare: 0.3, shortcutPriority: true });
  assert.equal(experimentLibrary({ ...CHAIN_LIBRARY, connectivitySkeleton: true }, {}).connectivitySkeleton, undefined);
});

test('region_build builds a type over consecutive seeds, a brief, or a map region with its state', () => {
  const runs = regionBuild({ type: 'cover', shape: 'l', count: 2 });
  assert.deepEqual(runs.runs.map(run => run.seed), [4217, 4218]);
  const built = buildRegion(regionExample({ type: 'cover', shape: 'l', seed: 4218 }));
  assert.deepEqual(runs.runs[1].manifest, built.manifest);
  assert.equal(Object.values(runs.runs[1].loot).reduce((a, b) => a + b, 0), built.loot.length);
  assert.equal(runs.valid, true);
  // A map's region at its own seed is the stored build, and its state opens it.
  const map = generate('mcp', SMALL), stored = map.results.find(result => result.loot.length);
  const fromMap = regionBuild({ map: { seed: 'mcp', params: SMALL }, region: stored.brief.id });
  assert.deepEqual(fromMap.runs[0].manifest, stored.manifest);
  assert.deepEqual(fromMap.state, stateOf('mcp', SMALL, {}, { region: stored.brief.id }));
  assert.equal(fromMap.stateNote, undefined);
  assert.match(regionBuild({ map: { seed: 'mcp', params: SMALL }, region: stored.brief.id, count: 2 }).stateNote, /seeds after the first/);
  // Brief parameters are not part of a map's state, so the link can't show them (review 1443).
  const parameterised = regionBuild({ map: { seed: 'mcp', params: SMALL }, region: stored.brief.id, parameters: { tier: 2 } });
  assert.match(parameterised.stateNote, /brief parameters/);
  assert.throws(() => regionBuild({ type: 'cover', brief: stored.brief }), /exactly one of type/);
  assert.throws(() => regionBuild({ map: { seed: 'mcp', params: SMALL }, region: 'nowhere' }), /no region nowhere/);
  assert.throws(() => regionBuild({ type: 'cover', count: 101 }), /count must be a whole number from 1 to 100/);
  assert.throws(() => regionBuild({ type: 'cover', parameters: { tier: [1] } }), /parameters.tier must be a string, number or boolean/);
});

test('the MCP generates a map, validates it, and bounds what it runs', async () => {
  const call = (id, name, args) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
  const region = generate('mcp', SMALL).results[0].brief.id;
  const invalidBrief = regionExample({ type: 'depot', seed: 42 });
  invalidBrief.portals[0].x = 999;
  const requests = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    { jsonrpc: '2.0', method: 'notifications/initialized', params: {} },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    call(3, 'map_generate', { seed: 'mcp', params: SMALL }),
    call(4, 'library_validate', { library: CHAIN_LIBRARY }),
    call(5, 'map_batch', { count: 6, diagnose: true }),
    call(6, 'map_generate', {}),
    call(8, 'library_get', { params: { zoneWidth: 24, zoneHeight: 12 } }),
    call(9, 'map_generate', { seed: 'mcp', params: SMALL, picture: true, region: 'nowhere' }),
    call(10, 'map_generate', { seed: 'mcp', params: SMALL, region: 'nowhere' }),
    call(11, 'map_generate', { seed: 'mcp', params: SMALL, picture: true, region }),
    call(12, 'region_build', { type: 'cover', count: 2, picture: true }),
    call(13, 'region_build', { map: { seed: 'mcp', params: SMALL }, region }),
    call(14, 'region_build', { type: 'cover', count: 9, picture: true }),
    call(15, 'map_generate', { seed: 'mcp', params: SMALL, library: CHAIN_LIBRARY }),
    call(16, 'region_build', { brief: invalidBrief, count: 2, picture: true }),
    call(17, 'map_generate', { state: stateOf('mcp', SMALL), seed: 'other' }),
    call(18, 'library_validate', {}),
    call(19, 'library_validate', { library: {}, state: {} }),
    { jsonrpc: '2.0', id: 7, method: 'nope' },
  ];
  // The server answers each line in turn and exits when its input ends, so no wait is guessed.
  const first = await run('map/tools/mcp.mts', [], `${requests.map(r => JSON.stringify(r)).join('\n')}\nnot json\n`);
  const replies = new Map(first.out.trim().split('\n').map(line => JSON.parse(line)).map(m => [m.id, m]));
  const body = id => JSON.parse(replies.get(id).result.content[0].text);
  assert.ok(replies.get(1).result.capabilities.tools);
  const toolNames = replies.get(2).result.tools.map(tool => tool.name);
  for (const tool of replies.get(2).result.tools) assert.equal(tool.inputSchema.oneOf, undefined, tool.name);
  assert.deepEqual(toolNames.slice(0, 6), ['map_generate', 'region_build', 'map_validate', 'library_validate', 'map_batch', 'library_get']);
  assert.ok(toolNames.includes('workshop_discover') && toolNames.includes('workshop_compare'));
  const generated = body(3);
  assert.equal(generated.map.wire, 8);
  assert.deepEqual(generated.defects, []);
  // Results carry the link that opens the same view in the Map Lab (22.8 rule 3, #1674).
  const opens = async (link) => mapLabStateFromFragment(new URL(link).hash);
  assert.deepEqual(await opens(generated.link), stateOf('mcp', SMALL));
  assert.match(body(15).linkNote, /carries no library of its own/);
  assert.equal(body(4).valid, true);
  assert.equal(replies.get(5).result.isError, true);
  assert.match(body(5).error, /a diagnosed batch takes at most 5 maps/);
  assert.match(body(6).error, /seed must be a string or number/);
  assert.match(body(17).error, /state or a map recipe/);
  for (const id of [18, 19]) assert.match(body(id).error, /exactly one of library and state/);
  assert.equal(body(8).name, 'diamond-24x12');
  assert.match(body(9).error, /no region nowhere in this map/);
  assert.match(body(10).error, /region and includeMap go with picture: true/);
  // A picture comes back as image content beside its facts, without the map unless asked (#1673).
  const [facts, image] = replies.get(11).result.content;
  assert.equal(image.type, 'image');
  assert.equal(image.mimeType, 'image/png');
  assert.deepEqual(Buffer.from(image.data, 'base64'), Buffer.from(picturePng(picture(generate('mcp', SMALL).results, { region }))));
  const pictured = JSON.parse(facts.text);
  assert.equal(pictured.picture.summary.region, region);
  assert.equal(pictured.map, undefined);
  assert.deepEqual(pictured.defects, []);
  assert.deepEqual(await opens(pictured.link), stateOf('mcp', SMALL, {}, { region }));
  // region_build: one picture a seed, as the core draws it; a map region's link opens it.
  const [built, ...images] = replies.get(12).result.content;
  assert.deepEqual(JSON.parse(built.text).runs.map(r => r.seed), [4217, 4218]);
  assert.deepEqual(Buffer.from(images[1].data, 'base64'), Buffer.from(picturePng(picture([buildRegion(regionExample({ type: 'cover', seed: 4218 }))]))));
  assert.deepEqual(await opens(body(13).link), stateOf('mcp', SMALL, {}, { region }));
  assert.match(body(14).error, /a pictured region_build takes at most 8 seeds/);
  // A failure to build a preview must not turn the individual seed reports into a tool error.
  const failed = body(16);
  assert.equal(failed.valid, false);
  assert.deepEqual(failed.runs.map(run => run.seed), [42, 43]);
  for (const run of failed.runs) assert.match(run.errors[0], /Invalid brief: Portal .*perimeter/);
  assert.equal(failed.link, undefined);
  assert.equal(failed.state, undefined);
  assert.equal(replies.get(7).error.code, -32601);
  assert.equal(replies.get(null).error.code, -32700);

  const second = await run('map/tools/mcp.mts', [], `${JSON.stringify(call(1, 'map_validate', { map: generated.map, diagnose: true }))}\n`);
  const validated = JSON.parse(JSON.parse(second.out).result.content[0].text);
  assert.equal(validated.valid, true);
  assert.deepEqual(validated.brokenPromises, []);
});

test("the developer tools serve the map lab, strip types, and nothing else", async (t) => {
  const replayDir = mkdtempSync(path.join(tmpdir(), 'test-tools-'));
  const arena = await createArenaServer({ replayDir, profileSummary: false, devTools: 'all' });
  const base = await listen(arena);
  t.after(async () => { await arena.close(); rmSync(replayDir, { recursive: true, force: true }); });
  const page = await fetch(`${base}/dev/map`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /html/);
  assert.match(await page.text(), /Map Lab/);
  for (const served of ['/map/tools/lab/app.ts', '/map/tools/core.ts', '/map/chain.ts', '/map/engines.ts', '/map/macro/src/chain/map.ts', '/map/micro/compose.ts', '/map/kernel/contract.ts', '/shared/shape.ts', '/shared/shape-queries.ts']) {
    const response = await fetch(`${base}${served}`);
    assert.equal(response.status, 200, served);
    assert.match(response.headers.get('content-type'), /javascript/, served);
  }
  assert.deepEqual(await (await fetch(`${base}/dev/experiments.json`)).json(), {}, 'a plain server plays no experiments');
  // Types are erased, and the bare `sat` and `pathfinding` resolve to their wrapped modules, for
  // workers too. Each wrapped package works as an ES module.
  const shape = await (await fetch(`${base}/shared/shape-queries.ts`)).text();
  assert.match(shape, /from ["']\/vendor\/sat\.mjs["']/);
  assert.doesNotMatch(shape, /from ["']sat["']/);
  assert.match(await (await fetch(`${base}/map/tools/route.ts`)).text(), /from ["']\/vendor\/pathfinding\.mjs["']/);
  const vendored = async (name) => (await import(`data:text/javascript,${encodeURIComponent(await (await fetch(`${base}/vendor/${name}.mjs`)).text())}`)).default;
  const SAT = await vendored('sat'), PF = await vendored('pathfinding');
  assert.equal(SAT.testCircleCircle(new SAT.Circle(new SAT.Vector(0, 0), 2), new SAT.Circle(new SAT.Vector(3, 0), 2)), true);
  assert.deepEqual(new PF.AStarFinder({ allowDiagonal: true, dontCrossCorners: true }).findPath(0, 0, 2, 0, new PF.Grid([[0, 1, 0], [0, 0, 0]])),
    [[0, 0], [0, 1], [1, 1], [2, 1], [2, 0]]);
  // Without a dev tools policy the game client's shared modules are untouched (it maps `sat` by import map).
  const plain = await createArenaServer({ replayDir, profileSummary: false });
  const plainBase = await listen(plain);
  t.after(() => plain.close());
  assert.match(await (await fetch(`${plainBase}/shared/shape-queries.ts`)).text(), /from ['"]sat['"]/);
  const library = await fetch(`${base}/map/macro/content/diamond-12x6.json`);
  assert.match(library.headers.get('content-type'), /json/);
  for (const refused of ['/map/tools/server.mts', '/map/tools/cli.mts', '/map/tools/sweep.mts', '/map/macro/package.json', '/map/macro/node_modules/typescript/package.json',
    '/package.json', '/.env.local', '/map/tools/lab/%2e%2e/server.mts', '/%2e%2e/%2e%2e/package.json', '/map/tools/lab/..%5c..%5cserver.mts'])
    assert.ok([403, 404].includes((await fetch(`${base}${refused}`)).status), refused);
});

test('the labs know every switch dev:preview passes, and give a lone region what a map does', () => {
  const script = JSON.parse(readFileSync('package.json', 'utf8')).scripts['dev:preview'];
  const flags = Object.fromEntries([...script.matchAll(/--([\w-]+)=(\S+)/g)]
    .map(([, name, value]) => [name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase()), value]));
  assert.deepEqual(PREVIEW_EXPERIMENTS, flags);
  assert.deepEqual(stateOf('preview', SMALL, PREVIEW_EXPERIMENTS).experiments, PREVIEW_EXPERIMENTS);
  const { cellClasses } = experimentLibrary(CHAIN_LIBRARY, PREVIEW_EXPERIMENTS);
  for (const [name, { regionType, params }] of Object.entries(cellClasses))
    assert.deepEqual({ ...experimentParameters(regionType, PREVIEW_EXPERIMENTS), ...CHAIN_LIBRARY.cellClasses[name].params }, params, name);
  assert.deepEqual(experimentParameters('hall', {}), {});
});

test('custom saves reload without external libraries and CLI resolves module files', async () => {
  const custom = structuredClone(CHAIN_LIBRARY);
  custom.name = 'saved-custom';
  custom.tiles[0].weight = 2;
  const map = generate('custom-save', SMALL, custom);
  assert.deepEqual(readMap(JSON.parse(chainMapToJson(map))), map);
  assert.deepEqual(readMap(chainMapToBson(map, { results: false })), map);
  const result = await run('map/tools/cli.mts', ['validate', 'map/macro/content/diamond-12x6.json']);
  assert.equal(result.code, 0, result.err);
  assert.equal(JSON.parse(result.out).valid, true);
});

test('file includes pin content revisions and reuse a parsed top library', async () => {
  const { readLibraryFile } = await import('../map/tools/library-files.mts');
  const dir = mkdtempSync(path.join(tmpdir(), 'module-revisions-'));
  try {
    const top = { name: 'revisions', version: 3, zonePlan: 'diamond', zoneWidth: 12, zoneHeight: 6,
      passabilityRules: 'matched', fitPlacedSetPieces: true, includes: [{ name: 'base', version: 1 }, { name: 'base', version: 2 }], setPieceClasses: [] };
    for (const version of [1, 2]) writeFileSync(path.join(dir, `base@${version}.json`), JSON.stringify({
      schema: 1, name: 'base', version, tiles: [{ id: `revision-${version}` }],
    }));
    // No top file exists: the CLI's already-parsed object must be used as given.
    const file = path.join(dir, 'library.json');
    assert.deepEqual(readLibraryFile(file, top).tiles.map(t => t.id), ['revision-1', 'revision-2']);
    const missing = { ...top, includes: [{ name: 'base', version: 3 }] };
    assert.throws(() => readLibraryFile(file, missing), /cannot load module base.*base@3.json/);
    const invalid = { ...top, includes: [{ name: 'base', version: '../2' }] };
    assert.throws(() => readLibraryFile(file, invalid), /invalid module content version/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
