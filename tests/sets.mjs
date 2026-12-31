import { spawnSync, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { acquireMachineLock, LOCK_ENV } from './helpers/machine-lock.js';
import { buildCore } from '../tools/build-core.mjs';

// Test sets (31, "Test sets"; #800): every test file belongs to exactly one set, named for what it
// validates. A set lists its fast, slow and browser members and the source paths whose change
// should prompt it. Run sets through the thin reporter:
//   npm run brief -- test:set physics            the set's fast files
//   npm run brief -- test:set micro:depot        the micro files whose name holds "depot"
//   npm run brief -- test:set rooms --slow       fast and slow files
//   npm run brief -- test:set physics --browser  then its browser scripts, one at a time
//   node tests/sets.mjs browser [set|set:word ...]  browser scripts alone: every set's (npm run test:browser) or these
//   node tests/sets.mjs list                     sets, member counts and recorded time
//   node tests/sets.mjs changed [base]           sets whose sources or tests this branch touched
// Members are file stems (`physics-prediction` matches tests/physics-prediction.test.js and
// tests/physics-prediction.browser.mjs), or a prefix ending in `*` for a family that shares one.
// A browser script drives Chrome: *.browser.mjs or .mts in BROWSER_DIRS, and tests/browser.mjs. A script
// in another directory is found only once its directory joins BROWSER_DIRS. Why each set's slow and browser members exist is 31's per-set table.

/** @type {Record<string, { about: string, fast: string[], slow?: string[], browser?: string[], sources: string[] }>} */
export const SETS = {
  tooling: {
    about: 'the test and CI tooling, the tools/ scripts, documentation and licence checks',
    fast: ['brief-reporter', 'ci-cancel-pr-runs', 'ci-slow-failures', 'doc-links', 'doc-reads', 'forgejo-usage', 'machine-lock',
      'third-party-notices', 'vendor-modules', 'source-provenance', 'timing', 'profiler', 'sets', 'encoding-damage',
      // tools/navigation/*.mjs, the navigation report's library; they import nothing under shared/navigation.
      'navigation-clearance', 'navigation-graph', 'navigation-optimistic', 'git-identity-hook', 'clean-worktree'],
    sources: ['tests/*.mjs', 'tests/helpers/**', 'tools/**', '.forgejo/**', 'docs/**', 'AGENTS.md', 'package.json', '.gitattributes', 'THIRD-PARTY-NOTICES*', 'shared/profiler.ts'],
  },
  geometry: {
    about: 'shapes, clipping, math and free-space meshes every system shares',
    fast: ['shape', 'shape-clipping', 'shape-construction', 'math', 'sight-core', 'collision-core', 'core-wasm-audit', 'layouts', 'free-space', 'map-cell-primitives', 'obstacle-types'],
    browser: ['sight-core'],
    sources: ['shared/shape*.ts', 'shared/math.ts', 'shared/core.ts', 'shared/sight-core.ts', 'shared/sight.ts', 'tests/helpers/float-digest.js', 'tests/helpers/sight-cases.js', 'tools/build-core.mjs', 'tools/generate-layouts.mjs', 'tools/generate-wire.mjs', 'shared/simulation/words.ts', 'shared/simulation/tick-layout.generated.ts', 'rust/core/**', 'rust/layout-derive/**', 'rust/room/**',
      // collision-core checks the core's queries against movement.ts, playable-area.ts and shape-queries.ts (#1233).
      'shared/movement.ts', 'shared/obstacle-types.ts', 'shared/playable-area.ts', 'shared/gate-index.ts', 'shared/free-space.ts', 'shared/vector.ts', 'shared/numbers.ts', 'shared/buckets.ts', 'shared/index-heap.ts'],
  },
  client: {
    about: 'what the browser draws and how it presents and buffers frames',
    fast: ['actor-art', 'art-state', 'art-tools', 'appearance', 'appearance-names', 'event-light', 'eye', 'camera-director', 'palette', 'snapshot-buffer', 'arena-socket', 'lab-walk', 'diagnostics-episodes', 'tile-recorder', 'blood', 'svg-art', 'svg-art-roundtrip', 'art-drawers', 'art-params', 'art-overdraw', 'dev-nav', 'interface-tokens'],
    browser: ['art-witness', 'art-lab', 'overhead', 'dev-view', 'containers', 'blood', 'gladiator-hud'],
    sources: ['public/**', 'shared/relational-frame.ts', 'shared/blood.ts', 'shared/appearance-names.ts', 'shared/gladiator-cards.ts',
      'shared/run-geometry.ts', 'shared/building-styles.ts', 'shared/runtime-tuning.ts'],
  },
  simulation: {
    about: 'game rules, items, bots, navigation, sight and projections, and the legacy generator',
    fast: ['simulation', 'player-relations', 'boundary-core', 'tick-match', 'tick-adapter', 'tick-codec-parity', 'new-tick-match', 'characterization-physics', 'equipment', 'loot-tiers', 'loot-containers', 'explosive-barrel', 'item-*', 'ground-items', 'cache-preparation', 'traps', 'transit', 'gladiator-*',
      'utility-use', 'hearing', 'hearing-bots', 'hunting', 'hunter-planning', 'discovery', 'visibility', 'view', 'view-items',
      'presentation', 'frame-layers', 'rewind', 'reloading', 'mine-fuse', 'input-queue', 'input-clock',
      'movement-preparation', 'bot-discovery', 'bot-memory', 'navigation-knowledge', 'core-navigation', 'map-boundary', 'map-sealed', 'route', 'boundaries', 'arena', 'playability',
      'shared-rules', 'content', 'enum-tables', 'events', 'relational-projection', 'wire-ids'],
    slow: ['characterization-physics-bots', 'tick-adapter-match', 'view-live-map', 'reloading'],
    browser: ['hearing', 'transit'],
    sources: ['rust/room/**', 'shared/wire-schema.generated.ts', 'shared/simulation*', 'shared/simulation/**', 'shared/client-input.ts', 'shared/movement.ts', 'shared/obstacle-types.ts', 'shared/sight.ts', 'shared/gate-index.ts', 'shared/obstacle-cache.ts', 'shared/buckets.ts', 'shared/view.ts', 'shared/discovery.ts', 'shared/equipment.ts',
      'shared/config/**', 'shared/item-instances.ts', 'shared/enum-tables.ts', 'shared/loot-tiers.ts', 'shared/gate-query.ts', 'shared/presentation.ts',
      'shared/frame-layers.ts', 'shared/relational-frame.ts', 'shared/input-clock.ts', 'shared/navigation/**', 'shared/map.ts', 'shared/map/**', 'shared/playable-area.ts', 'shared/types.ts', 'shared/waiting-yard.ts',
      'shared/events.ts',
      // The engine too: the physics characterization baselines are this set's (#920).
      'shared/physics/**', 'tests/characterization-physics-scenarios.js'],
  },
  physics: {
    about: 'the Rapier physics engine, its items, hook, ballistics and physical navigation',
    fast: ['physics-*', 'bot-intents'],
    slow: ['physics-navigation'],
    browser: ['physics-*'],
    sources: ['shared/relational-frame.ts', 'shared/physics/**', 'shared/simulation/swept.ts', 'shared/motor-core.ts', 'tools/physics/metrics.mjs',
      'public/physics-*', 'public/dev/physics-lab*', 'public/dev/squish-shell.js'],
  },
  rooms: {
    about: 'the server: rooms, matchmaking, recording and replay, the map pool and live-map wiring',
    fast: ['server', 'server-*', 'match', 'room-*', 'recording', 'recording-failure', 'recording-format', 'replay-*', 'waiting', 'shutdown', 'http-json',
      'client-config', 'edge-link', 'edge-contract', 'latency', 'map-pool', 'map-generator', 'live-map', 'live-map-adapter', 'wire-codec', 'fast-delta', 'fast-delivery', 'loot-container-room'],
    slow: ['live-map', 'live-map-adapter', 'live-map-extra-chargers', 'live-recipe', 'map-generator', 'room-arena', 'room-hosts', 'room-sizes'],
    browser: ['browser', 'default-room', 'wire-codec', 'edge'],
    sources: ['server/**', 'rust/edge/**', 'rust/room/**', 'shared/config/**', 'public/arena-socket.js', 'shared/recording.ts',
      'shared/recording-format.ts', 'shared/keyed-list.ts', 'shared/relational-frame.ts', 'shared/wire-*.ts', 'shared/gzip.ts', 'shared/fast-state.ts', 'shared/protocol.ts', 'shared/client-input.ts', 'map/live*.ts'],
  },
  macro: {
    about: 'macro generation, the chain and its library, map tools and the Map Lab (also npm run test:mapgen)',
    fast: ['map-access-conservatism', 'map-authored-seams', 'map-block-library-audit', 'map-clear-tiles',
      'map-entrypoint',
      'macro-light', 'map-lab-draft-safety', 'map-lab-routes', 'map-library', 'map-navigation-structure', 'map-navigation-structure-cli',
      'map-passable-margins', 'map-placement-trace', 'map-portal-thorough', 'map-skeleton', 'map-sparse-sides', 'map-sweep', 'map-tools*', 'map-library-preview', 'portal-graph', 'region-workshop*'],
    slow: ['map-library', 'map-macro-sizes', 'map-clear-tiles', 'map-container', 'map-sweep-replay', 'map-lab-routes', 'map-tools', 'map-chain-sweep', 'portal-graph'],
    browser: ['lab', 'placement', 'placeables'],
    sources: ['map/macro/**', 'map/kernel/**', 'shared/config/**', 'map/tools/**', 'map/*.ts',
      'shared/run-geometry.ts', 'tools/region-workshop.mjs'],
  },
  micro: {
    about: 'region builders and their machinery and the micro labs; select one type with micro:<type> (also npm run test:micro)',
    fast: ['micro-*', 'element', 'region-examples', 'appearance-descriptor', 'building-styles'],
    slow: ['micro-*'],
    browser: ['micro-lab', 'region-explorer', 'decomposition-lab', 'generation-demo'],
    sources: ['map/micro/**', 'map/kernel/**', 'shared/config/**', 'shared/run-geometry.ts', 'shared/building-styles.ts',
      'public/micro-lab*', 'public/region-editor*', 'public/decomposition-*', 'public/generation-demo*'],
  },
};

const FAST_DIR = 'tests', SLOW_DIR = 'tests/slow', BROWSER_DIRS = ['tests', 'map/tools/tests'];
export const stem = file => path.basename(file).replace(/\.(test\.js|browser\.mjs|browser\.mts|mjs)$/, '');
export const matches = (pattern, name) => pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern;
const listed = (dir, suffix) => existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith(suffix)).map(f => `${dir}/${f}`) : [];

/** Every unit and browser test file, by tier. A browser script is found by its name, so a new one cannot escape
 * the catalog test, and `npm run test:browser`, the union of the sets' browser members, runs it. */
export function inventory() {
  const browser = [...BROWSER_DIRS.flatMap(dir => [...listed(dir, '.browser.mjs'), ...listed(dir, '.browser.mts')]), `${FAST_DIR}/browser.mjs`]
    .filter(file => existsSync(file)).sort();
  return { fast: listed(FAST_DIR, '.test.js'), slow: listed(SLOW_DIR, '.test.js'), browser };
}

/** Run browser scripts one at a time, reporting each with its time, so one failure hides none of the rest. */
export function runBrowser(scripts, env = process.env, run = script => spawnSync(process.execPath, [script], { stdio: 'inherit', env }).status) {
  const failed = [];
  const started = Date.now();
  for (const script of scripts) {
    const at = Date.now();
    // Browser scripts are not node:test files; a reporter in NODE_OPTIONS would only get in their way.
    const status = run(script, { ...env, NODE_OPTIONS: '' });
    console.log(`${status === 0 ? 'ok  ' : 'FAIL'} ${script} ${((Date.now() - at) / 1000).toFixed(1)}s`);
    if (status !== 0) failed.push(script);
  }
  console.log(`browser: ${scripts.length - failed.length} ok, ${failed.length} failed, ${((Date.now() - started) / 1000).toFixed(0)} s${failed.length ? `
  failed: ${failed.join(' ')}` : ''}`);
  return failed.length ? 1 : 0;
}

/** The sets each file of `files` (a tier's list) belongs to, by its stem. */
export function membership(files, tier) {
  return new Map(files.map(file => [file, Object.keys(SETS).filter(name => (SETS[name][tier] ?? []).some(p => matches(p, stem(file))))]));
}

/** The files `selector` names in `tier`: a set, or `set:word` for its members whose stem holds the word. */
export function resolve(selector, tier, files = inventory()[tier]) {
  const [name, word] = selector.split(':');
  if (!SETS[name]) throw new Error(`Unknown test set ${JSON.stringify(name)}. Sets: ${Object.keys(SETS).join(', ')}.`);
  return files.filter(file => (SETS[name][tier] ?? []).some(p => matches(p, stem(file))) && (!word || stem(file).includes(word)));
}

/** The inventory tier for a repository path, including paths of deleted tests. */
function testTier(file) {
  const dir = path.posix.dirname(file);
  if (file.endsWith('.test.js')) {
    if (dir === FAST_DIR) return 'fast';
    if (dir === SLOW_DIR) return 'slow';
  }
  if (file === `${FAST_DIR}/browser.mjs` ||
    (BROWSER_DIRS.includes(dir) && /\.browser\.m[jt]s$/.test(file))) return 'browser';
}

/** Sets and extra tiers suggested by changed repository paths with forward slashes. */
export function selectionForChanges(changed) {
  const names = Object.keys(SETS);
  const selected = new Set();
  const tiers = new Set();
  for (const file of changed) {
    const tier = testTier(file);
    const owners = tier ? membership([file], tier).get(file) : [];
    if (owners.length) {
      for (const name of owners) selected.add(name);
      tiers.add(tier);
      continue;
    }
    for (const name of names) {
      if (SETS[name].sources.some(glob => path.matchesGlob(file, glob))) selected.add(name);
    }
  }
  return {
    sets: names.filter(name => selected.has(name)),
    flags: ['slow', 'browser'].filter(tier => tiers.has(tier)).map(tier => `--${tier}`),
  };
}

const USAGE = 'usage: node tests/sets.mjs <set|set:word ...> [--slow] [--browser] | browser [set|set:word ...] | list | changed [base]';

const recordedMs = () => {
  try {
    const runs = JSON.parse(readFileSync('test-results/test-times/test.json', 'utf8')).runs;
    return runs.at(-1)?.files ?? {};
  } catch { return {}; }
};

async function main(args) {
  const flags = new Set(args.filter(a => a.startsWith('--'))), names = args.filter(a => !a.startsWith('--'));
  if (names[0] === 'list') {
    const files = inventory(), ms = recordedMs();
    for (const name of Object.keys(SETS)) {
      const fast = resolve(name, 'fast', files.fast), slow = resolve(name, 'slow', files.slow), browser = resolve(name, 'browser', files.browser);
      const known = fast.filter(f => ms[f] !== undefined), total = known.reduce((sum, f) => sum + ms[f], 0);
      const time = known.length ? `, ${(total / 1000).toFixed(0)} s serial in the last npm test` : '';
      console.log(`${name.padEnd(11)} ${fast.length} fast, ${slow.length} slow, ${browser.length} browser${time}: ${SETS[name].about}`);
    }
    return 0;
  }
  if (names[0] === 'changed') {
    const base = names[1] ?? 'forgejo/main';
    const git = a => execFileSync('git', a, { encoding: 'utf8' }).split('\0').filter(Boolean);
    const diff = ref => git(['diff', '--name-only', '--no-renames', '-z', ref]);
    const changed = [...diff(`${base}...HEAD`), ...diff('HEAD'), ...git(['ls-files', '-z', '--others', '--exclude-standard'])];
    const { sets, flags: tierFlags } = selectionForChanges(changed);
    console.log(sets.length ? `sets touched since ${base}: ${sets.join(' ')}\n  npm run brief -- test:set ${[...sets, ...tierFlags].join(' ')}` : `no set's sources or tests changed since ${base}`);
    return 0;
  }
  const budgetMode = process.env.BUILD_BUDGETS;
  const lockMode = budgetMode === 'enforce' || budgetMode === 'report' ? 'exclusive' : 'shared';
  const withLock = async fn => {
    const lock = await acquireMachineLock('bench', { mode: lockMode });
    const env = { ...process.env, ...(!lock.inherited && !lock.skippedCi ? { [LOCK_ENV]: lockMode } : {}) };
    try { return await fn(env); } finally { lock.release(); }
  };
  if (names[0] === 'browser') {
    const files = inventory().browser, chosen = names.slice(1);
    const scripts = chosen.length ? [...new Set(chosen.flatMap(n => resolve(n, 'browser', files)))] : files;
    if (!scripts.length) { console.error(`no browser scripts in ${chosen.join(' ')}`); return 1; }
    return withLock(env => runBrowser(scripts, env));
  }
  if (!names.length) {
    console.error(USAGE);
    return 2;
  }
  const files = inventory();
  const unit = [...new Set(names.flatMap(n => [...resolve(n, 'fast', files.fast), ...(flags.has('--slow') ? resolve(n, 'slow', files.slow) : [])]))];
  const browser = flags.has('--browser') ? [...new Set(names.flatMap(n => resolve(n, 'browser', files.browser)))] : [];
  if (!unit.length && !browser.length) { console.error(`no test files in ${names.join(' ')}`); return 1; }
  return withLock(baseEnv => {
    // The thin reporter's record is named for the selection, so each keeps its own history.
    const env = { ...baseEnv, BRIEF_SCRIPT: `set-${names.join('+').replace(/:/g, '-')}${flags.has('--slow') ? '-slow' : ''}` };
    let status = 0;
    // Unit files run without the runner's global setup, and every stepping game loads the core, so it is
    // built once here, before them: none finds it missing or stale, and none builds it concurrently (docs/27).
    if (unit.length) {
      try { buildCore(); } catch (error) { console.error(error.message); return 1; }
      status = spawnSync(process.execPath, ['--test', '--test-concurrency=4', ...unit], { stdio: 'inherit', env }).status ?? 1;
    }
    if (browser.length && runBrowser(browser, env) !== 0) status ||= 1;
    return status;
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    // A mistyped set is a usage error, not a crash: say what exists instead of a stack.
    console.error(String(error.message ?? error));
    console.error(USAGE);
    process.exitCode = 2;
  }
}
