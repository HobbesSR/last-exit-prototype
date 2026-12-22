// Presentation-only sampled-colour screening (29.4). These ratios do not certify rendered
// or perceptual readability. Alpha, outlines, camera scale and motion need rendered witnesses.
import { THEMES, contrast, mix } from './palette.js';
import {
  resolveArtOptions, resolveGroundAppearance, resolvePropAppearance, sampleSpatialLight,
} from './appearance.js';

export const READABILITY_TIERS = Object.freeze({
  1: Object.freeze({
    fillMin: 1.80,
    rule: 'Threat and identity fills require immediate recognition without relying on an outline.',
  }),
  2: Object.freeze({
    fillMin: 1.50, compositeFillMin: 1.35, strokeMin: 2.00,
    rule: 'Physical geometry requires fill separation or a separated fill with a strong perimeter stroke.',
  }),
  3: Object.freeze({
    fillMin: 1.10, fillMax: 1.35,
    rule: 'Surface history stays subdued so cosmetic marks do not mimic collision geometry.',
  }),
});

// A trap or hazard uses Tier 1 from its warning/activation through the end of danger (29.4).
export const ROLE_TIERS = Object.freeze({
  actor: 1, projectile: 1, 'motion-mine': 1, trap: 1, objective: 1, hazard: 1,
  wall: 2, building: 2, 'closed-door': 2, cover: 2, prop: 2,
  'pavement-crack': 3, 'patch-repair': 3, scorch: 3, 'drainage-stain': 3, 'doorstep-threshold': 3,
});

/** Assess opaque colour samples. Missing strokes cannot satisfy the composite allowance. */
export function assessContrast({ fill, stroke, substrate, tier }) {
  const thresholds = READABILITY_TIERS[tier];
  if (!thresholds) throw new RangeError(`Unknown readability tier ${tier}`);
  const fillRatio = contrast(fill, substrate);
  const strokeRatio = stroke == null ? null : contrast(stroke, substrate);
  const separatedFill = fillRatio >= thresholds.fillMin;
  const composite = thresholds.compositeFillMin != null
    && fillRatio >= thresholds.compositeFillMin && strokeRatio >= thresholds.strokeMin;
  const subdued = thresholds.fillMax == null || fillRatio <= thresholds.fillMax;
  return { tier, fillRatio, strokeRatio, pass: (separatedFill || composite) && subdued, rule: thresholds.rule };
}

const MATRIX_FIELDS = Object.freeze([
  Object.freeze({ id: 'cobalt-intersection', bounds: Object.freeze({ x: 0, y: 0, w: 100, h: 100 }), tint: 'cobaltBlue', intensity: 0.42, falloff: 0 }),
  Object.freeze({ id: 'magenta-transit-wash', bounds: Object.freeze({ x: 0, y: 0, w: 100, h: 100 }), tint: 'showtimeMagenta', intensity: 0.40, falloff: 0 }),
  Object.freeze({ id: 'amber-focal-edge', bounds: Object.freeze({ x: 0, y: 0, w: 100, h: 100 }), tint: 'sodiumAmber', intensity: 0.45, falloff: 0 }),
]);
const MATRIX_SUBSTRATES = Object.freeze([
  Object.freeze({ id: 'slatePaving', material: 'slatePaving' }),
  Object.freeze({ id: 'ground', role: 'ground' }),
]);
const MATRIX_SUBJECTS = Object.freeze([
  Object.freeze({ id: 'prop', fill: 0x8fa9a0, stroke: 0xdce8d7, tier: ROLE_TIERS.prop }),
]);

function substrateColor(substrate, art, field, options) {
  const bounds = field?.bounds || { x: 0, y: 0, w: 100, h: 100 };
  const items = resolveGroundAppearance({
    surfaces: substrate.material ? [{ id: substrate.id, bounds, material: substrate.material }] : [],
    lighting: { fields: field ? [field] : [] },
  }, options);
  const paving = items.find(item => item.layer === 'paving')?.ops.find(op => op.op === 'fillRect');
  const base = paving?.color ?? substrate.color ?? art.ink[substrate.role];
  const wash = items.find(item => item.layer === 'lighting')?.ops.find(op => op.op === 'fillRect');
  return wash ? mix(base, wash.color, wash.alpha) : base;
}

/**
 * Run the theme × (unlit + fields) × substrate × subject sweep, failures first with stable
 * order within each verdict. Defaults reproduce #737's current 48 sampled-colour combinations.
 * themes is a named palette table (or an array of palette IDs). fields are authored lighting
 * descriptors. Substrates name a material, theme role, or raw color. Subjects supply fill/stroke
 * colours and tier (or role). options carries resolveArtOptions overrides into every resolver.
 * Ratios remain unrounded. Callers may round them for display without changing the tier rules.
 */
export function appearanceMatrix({
  themes = THEMES, fields, substrates = MATRIX_SUBSTRATES,
  subjects = MATRIX_SUBJECTS, options = {},
} = {}) {
  const rows = [];
  const selectedFields = fields ?? options.overrides?.lighting?.fields ?? MATRIX_FIELDS;
  const themeIds = Array.isArray(themes) ? themes : Object.keys(themes);
  for (const theme of themeIds) {
    for (const field of [null, ...selectedFields]) {
      // Each row samples one field. Staged fields select the sweep, while the row's substrate
      // and subject must receive the same field rather than the whole staged replacement list.
      const overrides = options.overrides?.lighting?.fields ? {
        ...options.overrides, lighting: { ...options.overrides.lighting, fields: field ? [field] : [] },
      } : options.overrides;
      const resolverOptions = { ...options, overrides, palette: theme, lighting: field != null && options.lighting !== false };
      const art = resolveArtOptions(resolverOptions);
      const bounds = field?.bounds || { x: 0, y: 0, w: 100, h: 100 };
      const light = sampleSpatialLight(field ? [field] : [], bounds.x + bounds.w / 2, bounds.y + bounds.h / 2, art);
      for (const substrate of substrates) {
        const renderedSubstrate = substrateColor(substrate, art, field, resolverOptions);
        for (const subject of subjects) {
          const resolved = resolvePropAppearance(subject.fill, subject.stroke, light, resolverOptions);
          if (subject.stroke == null) resolved.stroke = null;
          rows.push({
            theme, field: field?.id ?? 'unlit', substrate: substrate.id, subject: subject.id,
            lighting: art.lighting, fill: resolved.fill, stroke: resolved.stroke, substrateColor: renderedSubstrate,
            assessment: assessContrast({ ...resolved, substrate: renderedSubstrate, tier: subject.tier ?? ROLE_TIERS[subject.role] }),
          });
        }
      }
    }
  }
  return rows.sort((a, b) => Number(a.assessment.pass) - Number(b.assessment.pass));
}
