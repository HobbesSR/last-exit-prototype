#!/usr/bin/env node
/**
 * The map CLI (53, "Tools"): maps from the generation chain (51), placed by macro and built by the game's
 * strategies, saved in wire version 8.
 */
import fs from 'node:fs';
import { readLibraryFile } from './library-files.mts';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { withoutOffParams } from '../chain.ts';
import { looksLikeBson } from '../macro/src/bson.ts';
import { chainMapToBson, chainMapToJson } from '../macro/src/chain/saving.ts';
import { CHAIN_LIBRARIES, batch, chainParams, checkMap, generate, parseJson, readMap, validateLibrary } from './core.ts';
import type { ToolMap } from './core.ts';
import { captureBaseline, compareSweep, positiveInteger, runSweep, sweepCases } from './sweep.mts';
import type { SweepBaseline } from './sweep.mts';
import { REACH_MODES, captureBriefs, replayBriefs, replayFailed, typesToReplay } from './sweep-briefs.mts';
import type { Reach } from './sweep-briefs.mts';
import { acquireMachineLock } from '../../tests/helpers/machine-lock.js';
import { measureNavigationStructure } from './navigation-structure.ts';
import { libraryPicture } from './library-picture.ts';
import { picture, pictureFacts, picturePng, pictureSvg } from './picture.ts';
import { mapLabState, mapStateLibrary, mapExperiments, stateExperiments, stateOf, withoutMapView } from './lab-state.ts';
import { libraryPreviewResult, libraryRequestState } from './library-mcp.mts';
import { labLink } from './dev-origin.mts';

const PARAM_FLAGS = '[--mode game|playground] [--zone-width N --zone-height N] [--exits N --contestants N --hunters N] [--starter-tools N]';
const HELP = `last-exit-map: maps from the generation chain (51), built by the game's region types

Commands:
  generate --seed SEED ${PARAM_FLAGS} [--cell-size N] [--library FILE] [--layout-only true] [--out FILE] [--format json|bson]
           [--png FILE] [--svg FILE] [--region ID]   (a picture of the built map, or of one region and its surroundings)
           [--skeleton kruskal|wilson|prim [--skeleton-extra-open 0|0.15|0.3]] [--shipyard-fences all|strong] [--plant-layout yard|works] [--spare-ground open|laydown] [--depot-layout yard|compound] [--hall-layout pillars|car-park] [--compound-layout ring|complex] [--ruins-layout shells|demolished] [--block-layout lots|city] [--district-layout regular|irregular] [--loot-profile standard|search] [--rubble-skins boulder|mixed|slab|brick|earth|waste] [--vehicles small|full]   (the Map Lab's experiment toggles)
           A link that opens the map in the Map Lab goes to stderr, or with a picture and no --out, into its facts.
  validate FILE [--library FILE] [--diagnose true]   (a saved map, read with the library it was made from; or a library)
  navigation FILE [--out FILE]   (measure navigation structure in a saved map)
  batch [--count N] [--seed PREFIX] ${PARAM_FLAGS} [--library FILE] [--diagnose true] [--out FILE]
  library [--zone-width N --zone-height N] [--out FILE] [--svg FILE --png FILE --entry ID --section tiles|setPieces]   (the generation chain's library for a zone size, by default 12 x 6)
  library_preview [--library FILE | --state FILE] [--section SECTION --entry ID] [--include-state true] [--svg FILE --png FILE --out FILE]
  generate --state FILE [--out FILE] [--svg FILE --png FILE]
  sweep [--jobs N] (--out FILE [--count N] | --check FILE)   (per-view content hashes over a pinned seed set)
  sweep [--jobs N] [--cache DIR] --capture-briefs FILE   (cache the baseline's region briefs and what built them, to replay)
  sweep [--jobs N] [--cache DIR] --check FILE --type T[,T] [--reach drifted|all|none]   (rebuild only those region types from the cache)
  help

Without --library, a map uses the bundled library authored for its zone size: ${CHAIN_LIBRARIES.map((l) => `${l.zoneWidth} x ${l.zoneHeight}`).join(', ')}.
--diagnose runs the game's per-region portal check beside the report. It takes about a minute on a game map.`;

const PARAMS = ['mode', 'zoneWidth', 'zoneHeight', 'exits', 'contestants', 'hunters', 'starterTools'];

/** Flags as `--name value` or `--name=value`. */
function options(args: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`);
    const equals = arg.indexOf('=');
    const name = equals < 0 ? arg.slice(2) : arg.slice(2, equals);
    const value = equals < 0 ? args[++i] : arg.slice(equals + 1);
    // Flags are kebab-case on the command line and camelCase in params.
    const key = name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    if (!value || (equals < 0 && value.startsWith('--'))) throw new Error(`missing value for --${name}`);
    result[key] = value;
  }
  return result;
}
const flag = (value: string | undefined): boolean => {
  if (value === undefined || value === 'false') return false;
  if (value === 'true') return true;
  throw new Error(`expected true or false, not ${value}`);
};
const params = (o: Record<string, string>) =>
  Object.fromEntries(PARAMS.filter(key => o[key] !== undefined).map(key => [key, o[key]]));
/** A library file, or nothing, so generation takes the bundled library for the map's zone size. */
const readLibrary = (file?: string): unknown =>
  file ? readLibraryFile(file) : undefined;

/** Check the pinned workload before taking a lock, expanding units or touching the briefs cache. */
function readBaseline(file: string): SweepBaseline {
  const baseline = parseJson(fs.readFileSync(file, 'utf8'), file) as SweepBaseline;
  const cases = baseline?.provenance?.cases;
  if (!Array.isArray(cases) || cases.length === 0)
    throw new Error(`${file}: baseline provenance.cases must be a non-empty array`);
  for (const [index, group] of cases.entries()) {
    const count = group?.count;
    if (!Number.isSafeInteger(count) || count < 1 || count > 0xffff_ffff)
      throw new Error(`${file}: baseline provenance.cases[${index}].count must be a positive integer within array length limits`);
  }
  if (!baseline.entries || typeof baseline.entries !== 'object' || Array.isArray(baseline.entries))
    throw new Error(`${file}: baseline entries must be an object`);
  return baseline;
}

function write(data: string | Uint8Array, out?: string): void {
  if (out) fs.writeFileSync(out, data);
  else process.stdout.write(data);
}
const output = (value: unknown, out?: string) => write(`${JSON.stringify(value, null, 2)}\n`, out);

/** The encoding follows --format, or the output file's extension. */
function writeMap(map: ToolMap, out: string | undefined, format: string | undefined, results: boolean): void {
  const encoding = format ?? (out?.toLowerCase().endsWith('.bson') ? 'bson' : 'json');
  if (encoding === 'bson') write(chainMapToBson(map, { results }), out);
  else if (encoding === 'json') write(`${chainMapToJson(map, { results }, 2)}\n`, out);
  else throw new Error(`unknown format: ${encoding}`);
}

/** A saved map or a library, decided from the bytes rather than the name. */
function readMapOrLibrary(file: string, library: unknown): { map: ToolMap } | { library: unknown } {
  const bytes = new Uint8Array(fs.readFileSync(file));
  if (looksLikeBson(bytes)) return { map: readMap(bytes, library) };
  const value = parseJson(new TextDecoder().decode(bytes), file) as Record<string, unknown> | null;
  return value?.format === 'last-exit-map' ? { map: readMap(value, library) } : { library: readLibraryFile(file, value) };
}

try {
  const [command = 'help', ...rest] = process.argv.slice(2);
  if (command === 'help' || command === '--help' || command === '-h') process.stdout.write(`${HELP}\n`);
  else if (command === 'library' || command === 'library_preview' || command === 'library-preview') {
    const o = options(rest);
    const state = libraryRequestState({
      params: params(o),
      ...(o.library === undefined ? {} : { file: o.library }),
      ...(o.state === undefined ? {} : { state: parseJson(fs.readFileSync(o.state, 'utf8'), o.state) }),
      ...(o.section === undefined ? {} : { section: o.section }),
      ...(o.entry === undefined ? {} : { entry: o.entry }),
    });
    const pictured = o.png !== undefined || o.svg !== undefined;
    if (pictured) {
      const drawn = libraryPicture(state);
      if (o.png !== undefined) fs.writeFileSync(o.png, picturePng(drawn));
      if (o.svg !== undefined) fs.writeFileSync(o.svg, pictureSvg(drawn));
    }
    if (command === 'library' && !pictured && o.state === undefined && o.entry === undefined && o.section === undefined) output(state.library, o.out);
    else output(await libraryPreviewResult(state, o, command === 'library' || flag(o.includeState)), o.out);
  }
  else if (command === 'generate') {
    const o = options(rest);
    const imported = o.state === undefined ? undefined : mapLabState(parseJson(fs.readFileSync(o.state, 'utf8'), o.state));
    if (imported !== undefined) {
      if (o.library !== undefined || o.cellSize !== undefined) throw new Error('--state cannot be combined with --library or --cell-size');
      o.seed ??= imported.seed;
      if (imported.experiments.skeleton !== undefined) o.skeleton ??= imported.experiments.skeleton;
      if (o.skeleton !== 'off' && imported.experiments.skeletonExtraOpen !== undefined) o.skeletonExtraOpen ??= String(imported.experiments.skeletonExtraOpen);
      if (imported.experiments.shipyardFences !== undefined) o.shipyardFences ??= imported.experiments.shipyardFences;
      if (imported.experiments.plantLayout !== undefined) o.plantLayout ??= imported.experiments.plantLayout;
      if (imported.experiments.spareGround !== undefined) o.spareGround ??= imported.experiments.spareGround;
      if (imported.experiments.depotLayout !== undefined) o.depotLayout ??= imported.experiments.depotLayout;
      if (imported.experiments.hallLayout !== undefined) o.hallLayout ??= imported.experiments.hallLayout;
      if (imported.experiments.compoundLayout !== undefined) o.compoundLayout ??= imported.experiments.compoundLayout;
      if (imported.experiments.ruinsLayout !== undefined) o.ruinsLayout ??= imported.experiments.ruinsLayout;
      if (imported.experiments.blockLayout !== undefined) o.blockLayout ??= imported.experiments.blockLayout;
      if (imported.experiments.districtLayout !== undefined) o.districtLayout ??= imported.experiments.districtLayout;
      if (imported.experiments.lootProfile !== undefined) o.lootProfile ??= imported.experiments.lootProfile;
      if (imported.experiments.rubbleSkins !== undefined) o.rubbleSkins ??= imported.experiments.rubbleSkins;
      if (imported.experiments.vehicles !== undefined) o.vehicles ??= imported.experiments.vehicles;
    }
    if (o.seed === undefined) throw new Error('generate requires --seed');
    const cellSize = o.cellSize === undefined ? undefined : Number(o.cellSize);
    if (o.region !== undefined && o.png === undefined && o.svg === undefined) throw new Error('--region chooses what --png or --svg draws');
    const toggled = o.skeleton !== undefined || o.skeletonExtraOpen !== undefined || o.shipyardFences !== undefined || o.plantLayout !== undefined || o.spareGround !== undefined || o.depotLayout !== undefined || o.hallLayout !== undefined || o.compoundLayout !== undefined || o.ruinsLayout !== undefined || o.blockLayout !== undefined || o.districtLayout !== undefined || o.lootProfile !== undefined || o.rubbleSkins !== undefined || o.vehicles !== undefined;
    if (toggled && o.library !== undefined) throw new Error('the experiment toggles apply to the bundled library; drop --library or the toggles');
    const experiments = mapExperiments({
      ...(o.skeleton !== undefined ? { skeleton: o.skeleton } : {}),
      ...(o.skeletonExtraOpen !== undefined ? { skeletonExtraOpen: Number(o.skeletonExtraOpen) } : {}),
      ...(o.shipyardFences !== undefined ? { shipyardFences: o.shipyardFences } : {}),
      ...(o.plantLayout !== undefined ? { plantLayout: o.plantLayout } : {}),
      ...(o.spareGround !== undefined ? { spareGround: o.spareGround } : {}),
      ...(o.depotLayout !== undefined ? { depotLayout: o.depotLayout } : {}),
      ...(o.hallLayout !== undefined ? { hallLayout: o.hallLayout } : {}),
      ...(o.compoundLayout !== undefined ? { compoundLayout: o.compoundLayout } : {}),
      ...(o.ruinsLayout !== undefined ? { ruinsLayout: o.ruinsLayout } : {}),
      ...(o.blockLayout !== undefined ? { blockLayout: o.blockLayout } : {}),
      ...(o.districtLayout !== undefined ? { districtLayout: o.districtLayout } : {}),
      ...(o.lootProfile !== undefined ? { lootProfile: o.lootProfile } : {}),
      ...(o.rubbleSkins !== undefined ? { rubbleSkins: o.rubbleSkins } : {}),
      ...(o.vehicles !== undefined ? { vehicles: o.vehicles } : {}),
    });
    // Keep the complete recipe, including body radii. chainParams resolves CLI aliases last.
    const recipeParams = chainParams({ ...imported?.params, ...params(o) });
    const library = toggled || imported !== undefined
      ? mapStateLibrary({ ...imported, params: recipeParams, experiments })
      : readLibrary(o.library);
    const map = generate(o.seed, recipeParams, library, cellSize);
    // A region id, selected cell or recorded solve belongs to the map that produced it.
    const recipe = stateOf(o.seed, recipeParams, experiments, o.region === undefined ? {} : { region: o.region });
    const linkedExperiments = stateExperiments(imported?.experiments, experiments);
    const resetView = imported && (imported.seed !== recipe.seed
      || !isDeepStrictEqual(withoutOffParams(imported.params), withoutOffParams(recipe.params))
      || !isDeepStrictEqual(imported.experiments, linkedExperiments)
      || (o.region !== undefined && o.region !== imported.region));
    const base = resetView ? withoutMapView(imported) : imported;
    const linkedState = { ...base, ...recipe, experiments: linkedExperiments };
    const link = o.library === undefined && cellSize === undefined ? await labLink(linkedState) : undefined;
    const pictured = o.png !== undefined || o.svg !== undefined;
    if (pictured) {
      const drawn = picture(map.results, linkedState.region === undefined ? {} : { region: linkedState.region });
      if (o.png !== undefined) fs.writeFileSync(o.png, picturePng(drawn));
      if (o.svg !== undefined) fs.writeFileSync(o.svg, pictureSvg(drawn));
      // Without --out, the picture's legend and summary go to stdout in place of the map.
      if (o.out === undefined) output({ ...pictureFacts(drawn), ...(link ? { link } : {}) });
    }
    if (link && (!pictured || o.out !== undefined)) process.stderr.write(`Map Lab: ${link}\n`);
    if (!pictured || o.out !== undefined) writeMap(map, o.out, o.format, !flag(o.layoutOnly));
  } else if (command === 'validate') {
    const [file, ...flags] = rest;
    if (!file || file.startsWith('--')) throw new Error('validate requires exactly one file');
    const o = options(flags);
    const read = readMapOrLibrary(file, o.library ? readLibrary(o.library) : undefined);
    const result = 'map' in read ? checkMap(read.map, { diagnose: flag(o.diagnose) }) : validateLibrary(read.library);
    output(result);
    if (!result.valid) process.exitCode = 1;
  } else if (command === 'navigation') {
    const [file, ...flags] = rest;
    if (!file || file.startsWith('--')) throw new Error('navigation requires exactly one map file');
    const o = options(flags);
    const read = readMapOrLibrary(file, undefined);
    if (!('map' in read)) throw new Error('navigation requires a saved map, not a library');
    output(measureNavigationStructure(read.map), o.out);
  } else if (command === 'batch') {
    const o = options(rest);
    const report = batch(o.seed ?? 'batch', o.count ?? 20, params(o), readLibrary(o.library), { diagnose: flag(o.diagnose) });
    output(report, o.out);
    if (!report.valid) process.exitCode = 1;
  } else if (command === 'sweep') {
    // It runs for minutes, so it is a command rather than part of npm test.
    const o = options(rest);
    if ([o.out, o.check, o.captureBriefs].filter((mode) => mode !== undefined).length !== 1)
      throw new Error('sweep needs exactly one of --out, --check or --capture-briefs');
    // A check reruns exactly what the baseline pinned, so it can't quietly cover less.
    const baselineFile = o.check ?? o.captureBriefs;
    const baseline = baselineFile ? readBaseline(baselineFile) : undefined;
    if (baseline && o.count) throw new Error("--check and --capture-briefs use the baseline's own cases; drop --count");
    const replay = o.type !== undefined;
    if (o.reach !== undefined && !replay) throw new Error('--reach goes with --check and --type');
    if (replay && o.check === undefined) throw new Error('--type goes with --check');
    if (o.cache !== undefined && !o.captureBriefs && !replay) throw new Error('--cache goes with --capture-briefs, or --check and --type');
    // All are checked before any map is generated or any file written.
    const cases = baseline?.provenance.cases ?? sweepCases(o.count ?? 120);
    const jobs = o.jobs === undefined ? undefined : positiveInteger('jobs', o.jobs);
    const reach = o.reach ?? 'drifted';
    if (!(REACH_MODES as readonly string[]).includes(reach)) throw new Error(`--reach is one of ${REACH_MODES.join(', ')}, not ${reach}`);
    const types = o.type === undefined ? undefined : typesToReplay(o.type);
    const started = performance.now();
    const elapsed = (digits = 0) => Number(((performance.now() - started) / 1000).toFixed(digits));
    const run = async () => {
      const lock = await acquireMachineLock('bench', { mode: 'shared' });
      try {
        if (baseline && types) {
          const report = await replayBriefs(baseline, types, { dir: o.cache, reach: reach as Reach, jobs });
          output({ ...report, seconds: elapsed(1) });
          if (replayFailed(report)) process.exitCode = 1;
        } else if (baseline && o.captureBriefs) {
          const { maps, regions } = await captureBriefs(baseline, o.cache, jobs);
          process.stderr.write(`cached ${regions} region briefs from ${maps} maps in ${elapsed()}s\n`);
        } else {
          const entries = await runSweep(cases, jobs);
          const seconds = elapsed(), count = Object.keys(entries).length;
          if (o.out) {
            output(captureBaseline(cases, entries), o.out);
            process.stderr.write(`captured ${count} maps in ${seconds}s\n`);
            return;
          }
          const drift = compareSweep(baseline!, entries);
          output({ checked: count, seconds, drift });
          if (drift.length) process.exitCode = 1;
        }
      } finally {
        lock.release();
      }
    };
    void run().catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
  } else throw new Error(`unknown command: ${command}`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
