// Effect art (#1703, 29.4.1). Fixed gameplay roles resolve once. Numeric tracks are constants
// or [birth, expiry] pairs. Colour tracks accept any number of [age, role] stops.
import { artRoleKnown, resolveArtRole } from './appearance.js';
import { L, T } from './palette.js';

function colour(name) {
  if (Array.isArray(name)) return name.map(([age, role]) => [age, colour(role)]);
  const role = 'effect.' + name;
  if (!artRoleKnown(role)) throw new Error('Unknown effect role ' + role);
  return resolveArtRole(role);
}

const disc = (role, alpha, scale = 1) => ({ shape: 'disc', colour: colour(role), alpha, scale });
const ring = (role, width, alpha, scale = 1) => ({ shape: 'ring', colour: colour(role), width, alpha, scale });
const line = (role, width, alpha) => ({ shape: 'line', colour: colour(role), width, alpha });
const strand = (width, alpha, scale) => ({ shape: 'strand', colour: colour('web'), width, alpha, scale });
const cone = (role, alpha, spread) => ({ shape: 'cone', colour: colour(role), alpha, spread });
const fade = [1, 0];
const impact = [{ ...ring('impact', 3, fade, [0.3, 1]), pen: true }];
const wave = [{ ...ring('wave', 3, fade, [0.3, 1]), pen: true }];
const signal = [{ ...ring('signal', 3, fade, [0.3, 1]), pen: true }];
// The web pulls tight between four loose ends outside the director's role ring.
export const SNARE_REACH = 2.2;

export const EFFECTS = {
  __proto__: null,
  shock: impact, slash: impact, scan: wave, rail: wave,
  loot: signal, upgrade: signal, charge: signal,
  grapple: [{ ...strand(3, fade, [1.6, 0.72]), pen: true, ends: SNARE_REACH }],
  smoke: [...signal, disc('smoke', [0.45, 0], [0.4, 1])],
  'stun-pulse': [disc('pulse', [0.19, 0]), { ...ring('pulse', 3, fade), pen: true }],
  dash: [disc('wave', [0.16, 0], [0.65, 1]), { ...ring('wave', 3, fade, [0.65, 1]), pen: true }],
  explosion: [
    disc('blast', [0.32, 0], [0.8, 0.18]),
    { shape: 'fragments', colour: colour('impact'), width: 3, alpha: fade, scale: [0.72, 1], pen: true },
    { ...ring('spark', 2, fade, [0.5, 1]), detail: true },
  ],
  flash: [disc('flash', [0.35, 0]), { ...ring('flare', 3, fade), pen: true }],
  concussion: [disc('wave', [0.18, 0]), { ...ring('pressure', 3, fade), pen: true }, { ...ring('crest', 2, fade, [0.6, 1]), detail: true }],
  fallback: signal,
};

const grenade = role => [disc('shell', 1, 4.5), ring(role, 2, 1, 4.5)];
export const SHOTS = {
  __proto__: null,
  'throwing-star': [{ shape: 'spokes', colour: colour('star'), width: 2, count: 2, diameter: true, scale: 6, spin: 0.08 }],
  'explosive-grenade': grenade('blast'),
  flashbang: grenade('flare'),
  'concussion-grenade': grenade('wave'),
  tracer: [{ shape: 'wake', colour: colour('tracer'), trail: 0.7, pen: true }],
};

export const ROPE = [{ ...line('rope', 3, 0.85), pen: true }];
export const HOOK = [...ROPE, disc('tip', 0.95, 4)];
export const HEARD_RING = [ring('heard', 3, [0.85, 0]), ring('heard', 2, [0.5, 0], [1, 1.6])];
export const HEARD_ARROW = [{ ...cone('heard', [0.95, 0.35], 0.5), scale: 18 }];
export const SENSOR = [
  disc('reach', 0.08, 180), ring('beam', 1, 0.5, 180),
  { shape: 'spokes', colour: colour('beam'), alpha: 0.5, width: 2, count: 1, scale: 174, msPerRadian: 1200 },
];
export const WEB = [
  ring('web', 1.5, 0.29),
  { shape: 'spokes', colour: colour('web'), alpha: 0.22, width: 1, count: 8, detail: true },
  { ...strand(1, 0.26, 0.82), detail: true },
  { ...strand(1.5, 0.36, 0.46), detail: true },
];

export const BLOOD_STOPS = Object.freeze(colour([
  [0, 'fresh'], [0.25, 'drying'], [0.5, 'dried'], [0.75, 'faded'], [1, 'old'],
]));
export const DROP = [disc('fresh', 1, 2.5)];
// White mask in texture pixels. All paint stays within 13 pixels of the centre.
export const SPLAT = [
  disc('mask', 1, 8.5),
  { ...disc('mask', 1, 4), x: 8, y: -4 },
  { ...disc('mask', 1, 3.5), x: -7, y: 6 },
  { ...disc('mask', 1, 2.5), x: 3, y: 10 },
];

export const EVENT_LIGHT_TINTS = Object.freeze({
  __proto__: null,
  shock: T.crimsonRose, slash: T.crimsonRose, rail: T.electricTurquoise, scan: T.electricTurquoise,
  charge: T.cobaltBlue, grapple: T.ultraviolet, 'stun-pulse': T.ultraviolet, dash: T.electricTurquoise,
  explosion: T.hotOrange, flash: L.dirtyCream, concussion: T.electricTurquoise,
});
export const SHOT_LIGHT = { tint: T.hotOrange, radius: 44, strength: 0.4 };
export const FLAME_LIGHT = { tint: T.hotOrange, radius: 130, reach: 120, strength: 0.65 };
export const GLOW = { steps: 4, sides: 24, radiusScale: 1.5, alpha: fade };
