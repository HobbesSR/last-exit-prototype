// Versioned presentation inputs for appearance tools (22.8 A2). Never attached to a map.
import { DEFAULT_THEME, THEMES, swatchKey, themeColors, resolveColorExpression } from './palette.js';

export const ART_STATE_VERSION = 1;
export const ART_SCENE_PRESETS = Object.freeze([
  { id: 'witness', label: 'Full art witness', view: { x: 600, y: 400, zoom: 1.12 } },
  { id: 'storefront', label: 'Storefront wear tiers', view: { x: 660, y: 580, zoom: 1.12 } },
  { id: 'lighting', label: 'Regional lighting fields', view: { x: 600, y: 400, zoom: 0.9 } },
  { id: 'landmarks', label: 'Landmark silhouettes', view: { x: 660, y: 760, zoom: 0.8 } },
  { id: 'expanded-kits', label: 'Authored building catalogue', view: { x: 660, y: 300, zoom: 1.12 } },
  { id: 'kits', label: 'Building kit and decay comparison', view: { x: 600, y: 400, zoom: 0.8 } },
]);

export const ART_BUILDING_KITS = Object.freeze(['storefront', 'market', 'compound', 'plant', 'checkpoint', 'park', 'hall', 'ruins']);
export function defaultArtView({ scene = 'witness', kit = 'all', tier } = {}) {
  const preset = ART_SCENE_PRESETS.find(item => item.id === scene);
  if (!preset) throw new Error(`Unknown art scene ${scene}`);
  if (scene !== 'kits') return { ...preset.view };
  if (kit === 'all') return { x: tier ? 360 : 620, y: 1140, zoom: 0.4 };
  return { x: tier ? 360 : 620, y: 300, zoom: tier ? 2 : 1.2 };
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function requireObject(value, name) {
  if (!object(value)) throw new Error(`${name} must be an object`);
}
function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${name} must be finite`);
}

/** Clone inputs, fill defaults and reject unsupported versions. Extension fields round-trip. */
export function normalizeArtState(input = {}) {
  requireObject(input, 'Art state');
  const state = { tool: 'art', version: ART_STATE_VERSION, scene: 'witness', theme: DEFAULT_THEME,
    lighting: true, wear: true, fog: false, view: defaultArtView(input), roofs: 'auto', overrides: {},
    ...structuredClone(input) };
  if (state.tool !== 'art') throw new Error('Expected an art state');
  if (state.version !== ART_STATE_VERSION) throw new Error(`Unsupported art state version ${state.version}`);
  if (!Object.hasOwn(THEMES, state.theme)) throw new Error(`Unknown theme ${state.theme}`);
  for (const key of ['lighting', 'wear', 'fog']) if (typeof state[key] !== 'boolean') throw new Error(`${key} must be boolean`);
  if (!['auto', 'open', 'closed'].includes(state.roofs)) throw new Error('Unknown roof mode');
  requireObject(state.view, 'view');
  for (const key of ['x', 'y', 'zoom']) finite(state.view[key], `view.${key}`);
  if (state.view.zoom <= 0) throw new Error('view.zoom must be positive');
  if (state.seed !== undefined && !Number.isSafeInteger(state.seed)) throw new Error('seed must be a safe integer');
  if (state.kit !== undefined && state.kit !== 'all' && !ART_BUILDING_KITS.includes(state.kit)) throw new Error(`Unknown building kit ${state.kit}`);
  if (state.tier !== undefined && !['intact', 'weathered', 'damaged'].includes(state.tier)) throw new Error('Unknown decay tier');
  for (const key of ['grayscale', 'showBounds']) {
    if (state[key] !== undefined && typeof state[key] !== 'boolean') throw new Error(`${key} must be boolean`);
  }
  if (state.selectedField !== undefined && typeof state.selectedField !== 'string') throw new Error('selectedField must be a field id');
  if (state.dpr !== undefined) { finite(state.dpr, 'dpr'); if (state.dpr <= 0) throw new Error('dpr must be positive'); }
  if (state.viewport !== undefined) {
    requireObject(state.viewport, 'viewport');
    for (const key of ['width', 'height']) {
      if (!Number.isSafeInteger(state.viewport[key]) || state.viewport[key] <= 0) throw new Error(`viewport.${key} must be a positive safe integer`);
      if (state.viewport[key] * (state.dpr ?? 1) > Number.MAX_SAFE_INTEGER) throw new Error(`viewport.${key} at this dpr exceeds safe pixel dimensions`);
    }
  }
  if (state.selfPos !== undefined) {
    requireObject(state.selfPos, 'selfPos');
    for (const key of ['x', 'y']) finite(state.selfPos[key], `selfPos.${key}`);
  }
  if (state.probes !== undefined) {
    if (!Array.isArray(state.probes)) throw new Error('probes must be an array');
    for (const probe of state.probes) {
      requireObject(probe, 'probe');
      for (const key of ['x', 'y']) finite(probe[key], `probe.${key}`);
      for (const key of ['id', 'role', 'obstacleId', 'buildingId']) if (probe[key] !== undefined && typeof probe[key] !== 'string') throw new Error(`probe.${key} must be a string`);
      if (probe.tier !== undefined && ![1, 2, 3].includes(probe.tier)) throw new Error('Unknown probe tier');
      if (probe.substrate !== undefined) {
        requireObject(probe.substrate, 'probe.substrate');
        for (const key of ['x', 'y']) finite(probe.substrate[key], `probe.substrate.${key}`);
      }
    }
  }
  requireObject(state.overrides, 'overrides');
  const { swatches = {}, themes = {}, lighting } = state.overrides;
  requireObject(swatches, 'overrides.swatches');
  const named = {};
  for (const [name, value] of Object.entries(swatches)) {
    if (!/^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)?$/.test(name)) throw new Error(`Invalid swatch name ${name}`);
    const key = swatchKey(name);
    if (Object.hasOwn(named, key)) throw new Error(`Duplicate swatch override ${key}`);
    named[key] = value;
  }
  for (const value of Object.values(named)) resolveColorExpression(value, named);
  if (state.overrides.swatches) state.overrides.swatches = named;
  requireObject(themes, 'overrides.themes');
  for (const [theme, roles] of Object.entries(themes)) {
    if (!Object.hasOwn(THEMES, theme)) throw new Error(`Unknown override theme ${theme}`);
    requireObject(roles, `overrides.themes.${theme}`);
    themeColors(theme, state.overrides);
  }
  if (lighting !== undefined) {
    requireObject(lighting, 'overrides.lighting');
    if (lighting.fields !== undefined) {
      if (!Array.isArray(lighting.fields)) throw new Error('lighting.fields must be an array');
      const ids = new Set();
      for (const field of lighting.fields) {
        requireObject(field, 'lighting field');
        if (typeof field.id !== 'string' || !field.id || ids.has(field.id)) throw new Error('Lighting fields need unique IDs');
        ids.add(field.id);
        requireObject(field.bounds, 'field.bounds');
        for (const key of ['x', 'y', 'w', 'h']) finite(field.bounds[key], `field.bounds.${key}`);
        if (field.bounds.w <= 0 || field.bounds.h <= 0) throw new Error('Field bounds must have positive extents');
        if (field.intensity !== undefined) finite(field.intensity, 'field.intensity');
        if (field.falloff !== undefined) { finite(field.falloff, 'field.falloff'); if (field.falloff < 0) throw new Error('field.falloff must be nonnegative'); }
        if (field.tint !== undefined) resolveColorExpression(field.tint, swatches);
      }
    }
  }
  return state;
}

/** Human-readable source targets. A summary has no authority to write source. */
export function exportOverrides(input) {
  const state = normalizeArtState(input), changes = [], notes = [];
  for (const [name, value] of Object.entries(state.overrides.swatches ?? {})) {
    changes.push({ file: 'public/palette.js', constant: `SWATCHES.${name}`, value });
  }
  for (const [theme, roles] of Object.entries(state.overrides.themes ?? {})) {
    for (const [role, value] of Object.entries(roles)) changes.push({ file: 'public/palette.js', constant: `THEMES.${theme}.colors.${role}`, value });
  }
  const fields = state.overrides.lighting?.fields;
  const strategies = { 'arrival-wash': 'arrival', 'charging-rig-wash': 'charging', 'transit-warp-wash': 'transit', 'hunter-launch-wash': 'departure' };
  for (const field of fields ?? []) {
    const suffix = Object.keys(strategies).find(suffix => field.id.endsWith(`:${suffix}`));
    if (suffix) changes.push({ file: `map/micro/strategies/${strategies[suffix]}.ts`, constant: `appearance.lighting.fields (${suffix})`, value: field });
    else if (field.id.startsWith('region-type-light:')) changes.push({ file: 'map/micro/lighting.ts', constant: 'REGION_TYPE_LIGHTS', value: field });
    else if (field.id.startsWith('district-light-')) changes.push({ file: 'map/micro/lighting.ts', constant: 'regionalLightingFields', value: field });
    else if (['cobalt-intersection', 'amber-focal-edge', 'magenta-transit-wash', 'sf-wash'].includes(field.id)) {
      changes.push({ file: 'public/dev/art-scene.js', constant: `appearance.lighting.fields (${field.id})`, value: field });
    } else notes.push(`Lighting field ${field.id} needs an authored source target before applying it.`);
  }
  // A replacement is meaningful even with no surviving fields.
  const lighting = fields && { scene: state.scene, replaceFields: fields.map(field => field.id) };
  return { tool: 'art', version: ART_STATE_VERSION, ...(lighting ? { lighting } : {}), scope: 'Theme roles, surface materials, wear and spatial lighting. Fixed gameplay and identity roles retain their authored colors (#587).', changes, notes };
}
