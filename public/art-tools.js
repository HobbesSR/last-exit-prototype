// Pure appearance tool operations shared by browser, CLI and MCP (22.8 A3).
import { THEMES, SWATCHES, DEFAULT_THEME, resolveColorExpression, themeColors } from './palette.js';
import { normalizeArtState } from './art-state.js';
import { READABILITY_TIERS, ROLE_TIERS, assessContrast, appearanceMatrix } from './readability.js';
import { resolveBuildingAppearance, resolveObstacleAppearance, resolveGroundAppearance, MATERIAL_SWATCH } from './appearance.js';
import { baseLight, lightColor, lightingFields, mapLight } from './map-light.js';
import { stateFragment } from '../map/tools/tool-state.ts';

export const MAX_ART_ROWS = 4096;
export const ART_SCREENING = 'Sampled-colour screening. Rendered evidence comes from art_capture.';
const commands = ['themes', 'contrast', 'matrix', 'resolve'];
function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object`);
  return value;
}
function boundedArray(value, name, max = 32) {
  if (!Array.isArray(value) || !value.length || value.length > max) throw new Error(`${name} must contain 1 to ${max} entries`);
  return value;
}
function finite(value, name) {
  if (!Number.isFinite(value)) throw new Error(`${name} must be finite`);
  return value;
}
export function artRequestState(args = {}) {
  object(args, 'Arguments');
  if (args.state !== undefined) object(args.state, 'state');
  if (JSON.stringify(args).length > 262144) throw new Error('Art request exceeds 256 KiB');
  const input = { ...args.state };
  for (const key of ['theme', 'lighting', 'wear', 'overrides', 'scene', 'seed']) {
    if (args[key] !== undefined) input[key] = args[key];
  }
  if (args.fields !== undefined) {
    input.overrides = { ...input.overrides, lighting: { ...input.overrides?.lighting, fields: args.fields } };
  }
  if (args.kit !== undefined) {
    input.scene = 'kits';
    input.kit = args.kit;
    if (args.tier !== undefined) input.tier = args.tier;
    if (args.state?.scene !== 'kits') delete input.view;
  }
  return normalizeArtState(input);
}
const artOptions = state => ({ palette: state.theme, lighting: state.lighting, wear: state.wear, overrides: state.overrides });
export async function artLink(state, origin = '') {
  return `${origin.replace(/\/$/, '')}/dev/art${await stateFragment(normalizeArtState(state))}`;
}
function color(value, state) { return resolveColorExpression(value, state.overrides.swatches); }

function contrastResult(args, state) {
  const ink = themeColors(state.theme, state.overrides);
  const fill = color(args.fill ?? args.a, state);
  const stroke = args.stroke === undefined ? undefined : color(args.stroke, state);
  let substrate;
  if (args.substrateRole !== undefined) {
    substrate = ink[args.substrateRole];
    if (!Number.isInteger(substrate)) throw new Error('substrateRole must name a scalar theme role');
  } else substrate = color(args.substrate ?? args.b, state);
  const point = args.point ?? { x: 0, y: 0 };
  object(point, 'point'); finite(point.x, 'point.x'); finite(point.y, 'point.y');
  const options = artOptions(state), fields = lightingFields(null, options);
  if (fields.length > 32) throw new Error('At most 32 lighting fields are allowed');
  const light = mapLight(fields, { ...options, base: baseLight(null, options) })(point.x, point.y);
  const colors = { fill: lightColor(fill, light), substrate: lightColor(substrate, light),
    ...(stroke === undefined ? {} : { stroke: lightColor(stroke, light) }) };
  if (args.role !== undefined && !Object.hasOwn(ROLE_TIERS, args.role)) throw new Error(`Unknown readability role ${args.role}`);
  const tier = args.tier ?? ROLE_TIERS[args.role] ?? 2;
  return { colors, light, assessment: assessContrast({ ...colors, tier }) };
}
function matrixResult(args, state) {
  const selected = {};
  if (args.themes !== undefined) {
    selected.themes = boundedArray(args.themes, 'themes', Object.keys(THEMES).length);
    for (const theme of selected.themes) if (!Object.hasOwn(THEMES, theme)) throw new Error(`Unknown theme ${theme}`);
  }
  const fields = state.overrides.lighting?.fields;
  if (fields !== undefined) {
    if (!Array.isArray(fields) || fields.length > 32) throw new Error('fields must contain at most 32 entries');
    selected.fields = fields;
  }
  if (args.substrates !== undefined) {
    selected.substrates = boundedArray(args.substrates, 'substrates').map(item => {
      object(item, 'substrate');
      if (typeof item.id !== 'string') throw new Error('substrate needs an id');
      if ([item.role, item.material, item.color].filter(value => value !== undefined).length !== 1) throw new Error('substrate needs exactly one role, material or color');
      if (item.material !== undefined && !Object.hasOwn(MATERIAL_SWATCH, item.material)) throw new Error('Unknown substrate material');
      if (item.role !== undefined && !Number.isInteger(themeColors(state.theme)[item.role])) throw new Error('Unknown substrate role');
      return { ...item, ...(item.color === undefined ? {} : { color: color(item.color, state) }) };
    });
  }
  if (args.subjects !== undefined) {
    selected.subjects = boundedArray(args.subjects, 'subjects').map(item => {
      object(item, 'subject');
      if (typeof item.id !== 'string') throw new Error('subject needs an id');
      const tier = item.tier ?? ROLE_TIERS[item.role];
      if (!READABILITY_TIERS[tier]) throw new Error('subject needs a known tier or role');
      return { ...item, tier, fill: color(item.fill, state), ...(item.stroke === undefined ? {} : { stroke: color(item.stroke, state) }) };
    });
  }
  const count = (selected.themes?.length ?? Object.keys(THEMES).length) * ((selected.fields?.length ?? 3) + 1)
    * (selected.substrates?.length ?? 2) * (selected.subjects?.length ?? 1);
  if (count > MAX_ART_ROWS) throw new Error(`Matrix exceeds ${MAX_ART_ROWS} samples`);
  const rows = appearanceMatrix({ ...selected, options: artOptions(state) });
  return { rows, samples: rows.length, failures: rows.filter(row => !row.assessment.pass).length };
}
function geometry(descriptor, kind) {
  object(descriptor, 'descriptor');
  for (const key of ['x', 'y']) finite(descriptor[key], `descriptor.${key}`);
  const dimensions = kind === 'obstacle' && descriptor.r !== undefined ? ['r'] : ['w', 'h'];
  for (const key of dimensions) if (finite(descriptor[key], `descriptor.${key}`) <= 0) throw new Error(`descriptor.${key} must be positive`);
}
async function resolveResult(args, state) {
  const options = artOptions(state);
  if (args.kit !== undefined || (state.scene === 'kits' && !args.descriptor && !args.kind)) {
    const { createArtScene } = await import('./dev/art-scene.js');
    const fixture = createArtScene(state);
    const map = fixture.map;
    return { buildings: map.buildings.map(building => resolveBuildingAppearance(building, map.appearance, options)),
      obstacles: map.obstacles.map(obstacle => resolveObstacleAppearance(obstacle, map.appearance, options)),
      ground: resolveGroundAppearance(map.appearance, options), comparisons: fixture.comparisons };
  }
  const kind = args.kind ?? 'building';
  if (!['building', 'obstacle', 'ground'].includes(kind)) throw new Error('kind must be building, obstacle or ground');
  if (kind === 'ground') return resolveGroundAppearance(object(args.descriptor ?? args.appearance ?? {}, 'descriptor'), options);
  geometry(args.descriptor, kind);
  const appearance = args.appearance === undefined ? undefined : object(args.appearance, 'appearance');
  const resolver = kind === 'building' ? resolveBuildingAppearance : resolveObstacleAppearance;
  return resolver(args.descriptor, appearance, options);
}

export async function executeArtCommand(command, args = {}, { origin = '' } = {}) {
  if (!commands.includes(command)) throw new Error(`Unknown art command ${command}`);
  const state = artRequestState(args);
  let result;
  if (command === 'themes') result = { themes: Object.fromEntries(Object.entries(THEMES).map(([id, theme]) => [id, { label: theme.label, colors: themeColors(id, state.overrides) }])), swatches: SWATCHES, defaults: { theme: DEFAULT_THEME, lighting: true, wear: true }, tiers: READABILITY_TIERS };
  if (command === 'contrast') result = contrastResult(args, state);
  if (command === 'matrix') result = matrixResult(args, state);
  if (command === 'resolve') result = await resolveResult(args, state);
  return { screening: ART_SCREENING, state, result, link: await artLink(state, origin) };
}
