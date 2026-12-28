import { bloodAge, bloodFlight, bloodLanded, bloodStep } from '../shared/blood.ts';
import { bloodTuning } from '../shared/runtime-tuning.ts';
import { lightColor } from './map-light.js';
import { drawEffect, sampleColour } from './effect-drawer.js';
import { BLOOD_STOPS, DROP, SPLAT } from './effect-recipes.js';

export { BLOOD_STOPS };

// Blood (#1558 step 4; 13 F-23; 17.8 "Blood colour and age"; 29.4). A landed decal is an opaque splat on the ground
// plane whose colour follows its age through Corey's five stops. Its shape never changes with age. Age is rounded to
// `steps` steps, so aging redraws a decal only when it crosses one; a decal is also drawn when it first appears and
// whenever the layer is rebuilt. Blood in flight is a drop drawn each frame, like a shot.

/** How many steps a decal's age is rounded to by default (17.8, 29.4). */
export const BLOOD_AGE_STEPS = bloodTuning.ageSteps;

const TEXTURE = 'blood-decal';
const TEXTURE_SIZE = 32;
/** How far the splat's paint reaches from the texture's centre, in texels (`ensureTexture`). */
const SPLAT_REACH = 13;
/** A decal's displayed size at full scale: its paint reaches exactly the drop's `radius`, which the core keeps clear. */
const decalSize = radius => radius * TEXTURE_SIZE / SPLAT_REACH;

export function bloodColour(t) {
  return sampleColour(BLOOD_STOPS, t);
}

/** The colour a decal is drawn in at `tick`: its age rounded to one of `steps` steps. */
export function decalColour(drop, tick, steps = BLOOD_AGE_STEPS) {
  return bloodColour(bloodStep(bloodAge(drop, tick), steps) / Math.max(1, steps));
}

/** A stable per-decal turn and scale, so neighbouring splats differ: presentation only, from the ID. */
function variety(id) {
  let h = Math.imul(id + 1, 0x9e3779b1) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  return { angle: (h & 0xffff) / 0x10000 * Math.PI * 2, scale: 0.8 + ((h >>> 16) & 0xff) / 255 * 0.2 };
}

/** A white splat, tinted per decal: a body and three satellites, all within `SPLAT_REACH` of the centre. Made once per scene. */
function ensureTexture(scene) {
  if (scene.textures.exists(TEXTURE)) return;
  const g = scene.make.graphics({ x: 0, y: 0, add: false }), c = TEXTURE_SIZE / 2;
  drawEffect(g, SPLAT, { x: c, y: c });
  g.generateTexture(TEXTURE, TEXTURE_SIZE, TEXTURE_SIZE);
  g.destroy();
}

/**
 * The landed decals a view knows of, one tinted image each, kept from frame to frame. `draw` takes the decals and the
 * tick: an image is made for a decal it has not drawn, retinted only when the decal's age crosses a step, and destroyed
 * once the decal is no longer known. `redraws` counts every tint written, for checks.
 */
export class BloodDecals {
  constructor(scene, layer, steps = BLOOD_AGE_STEPS) {
    this.scene = scene; this.layer = layer; this.steps = steps;
    this.decals = new Map(); this.redraws = 0;
  }

  draw(decals, tick, view) {
    ensureTexture(this.scene);
    const keep = new Set();
    for (const drop of decals) {
      keep.add(drop.id);
      const step = bloodStep(bloodAge(drop, tick), this.steps);
      let decal = this.decals.get(drop.id);
      if (!decal) {
        const { angle, scale } = variety(drop.id), size = decalSize(drop.radius) * scale;
        const image = this.scene.add.image(drop.x, drop.y, TEXTURE).setDisplaySize(size, size).setRotation(angle);
        this.layer.add(image);
        decal = { image, step: -1 };
        this.decals.set(drop.id, decal);
      }
      if (decal.step !== step) {
        decal.image.setTint(lightColor(bloodColour(step / Math.max(1, this.steps)), view.light(drop.x, drop.y)));
        decal.step = step; this.redraws++;
      }
      decal.image.setVisible(view.nearView(drop.x, drop.y));
    }
    for (const [id, decal] of this.decals) if (!keep.has(id)) { decal.image.destroy(); this.decals.delete(id); }
    this.layer.setVisible(this.decals.size > 0);
  }

  /** Drop every image: a new map, or a rebuild, draws each known decal again. */
  reset() {
    for (const decal of this.decals.values()) decal.image.destroy();
    this.decals.clear();
  }
}

/**
 * Blood in flight at the drawn `tick` (fractional): each drop not yet landed, at its place between where it was thrown
 * and where it lands. Made once per frame, so the sight sample and the draw read the same positions, as shots do.
 */
export function projectBloodFlights(blood, tick) {
  const flights = [];
  for (const drop of blood) {
    if (bloodLanded(drop, Math.floor(tick))) continue;
    const f = bloodFlight(drop, tick);
    flights.push({ id: drop.id, x: drop.fromX + (drop.x - drop.fromX) * f, y: drop.fromY + (drop.y - drop.fromY) * f });
  }
  return flights;
}

/** Blood in flight, each drop where it is now, drawn only while that spot is lit. */
export function drawBloodInFlight(g, flights, { lit, nearView }) {
  for (const drop of flights) {
    if (!nearView(drop.x, drop.y) || !lit(drop.x, drop.y)) continue;
    drawEffect(g, DROP, drop);
  }
}
