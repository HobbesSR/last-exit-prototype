// Family 05 vector masters. Every costume uses the same local, forward-right
// coordinates. White masks carry the slot hues or the hunter's kit colour.
import { CONTESTANT_SLOTS, contestantLook, hunterTint } from './appearance.js';
import { css } from './palette.js';
import { silhouetteWidth } from './silhouette-pen.js';
import { actorAssets } from './actor-art-catalog.js';

const costumes = ['warden', 'specter', 'striker', 'pyromaniac', 'frost', 'hook', 'brawler'];
const weapons = Object.fromEntries(['pyromaniac', 'frost', 'hook', 'brawler'].map(kit => {
  const forearm = kit === 'brawler';
  return [kit, Object.freeze({ texture: `actor-${kit}-weapon`, width: forearm ? 24 : 30,
    height: 16, originX: forearm ? 6 / 24 : 5 / 30, originY: .5,
    mount: forearm ? 'forearm' : 'held' })];
}));
const svg = (content, viewBox, attributes = '', pen = 2.5) =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attributes} viewBox="${viewBox}">` +
  `<g stroke-width="${pen}" stroke-linejoin="round" stroke-linecap="round">${content}</g></svg>`;
const data = text => `data:image/svg+xml;base64,${btoa(text)}`;

// A column per stroked layer. Keep even the tallest sheet under 2048 texels.
// Include the two play cameras and the directed marker floor as samples.
const pens = [.75, .875, 1, 1.125, 1.25, 1.375, 1.5, 1.7, 1.9, 2.1, 2.33, 2.5, 2.68, 2.95, 3.25];
// Two texels per local unit match the gladiator body without oversampling arms.
const contestantLayers = Object.values(CONTESTANT_SLOTS).flatMap(slot =>
  slot.designs.map(name => `contestant-${name}`));
const sheets = [...costumes.map(name => `${name}-cloth`), ...Object.keys(weapons).map(name => `${name}-weapon`),
  'sleeve', 'forearm', ...contestantLayers].map(name => {
  const [, , width, height] = actorAssets[name].viewBox.split(/\s+/).map(Number);
  return { name, width: width * 2, height: height * 2 };
});

export function loadActorArt(loader) {
  for (const { name, width, height } of sheets) {
    const asset = actorAssets[name];
    // The catalog preserves double-quoted id and href attributes from the SVGs.
    // Prefix both so mirrored sleeves reference their own pen row.
    const rows = pens.map((pen, row) => svg(asset.content.replaceAll('id="', `id="r${row}-`).replaceAll('href="#', `href="#r${row}-`), asset.viewBox,
      `y="${row * height}" width="${width}" height="${height}"`, pen));
    const size = { width, height: height * pens.length };
    loader.svg(`actor-${name}`, data(svg(rows.join(''), `0 0 ${width} ${size.height}`)), size);
  }
  for (const name of [...costumes, 'contestant']) {
    for (const layer of name === 'contestant' ? ['face'] : ['identity', 'face']) {
      const asset = actorAssets[`${name}-${layer}`];
      loader.svg(`actor-${name}-${layer}`, data(svg(asset.content, asset.viewBox)), { width: 130, height: 130 });
    }
  }
}

export function registerActorFrames(textures) {
  for (const { name, width, height } of sheets) {
    const texture = textures.get(`actor-${name}`);
    for (const [row, pen] of pens.entries()) {
      texture.add(String(pen), 0, 0, row * height, width, height);
    }
  }
}

export function actorCostume(player) {
  if (player.role !== 'gladiator') return 'contestant';
  if (player.kit === 'hook' && player.hunter == null) return 'warden';
  return costumes.includes(player.kit) ? player.kit : 'warden';
}

// Held assets face right with the grip at their origin. Piston gloves replace
// the existing forearm image, preserving its elbow pivot and mirrored motion.
export function actorWeapon(player) {
  if (player.role !== 'gladiator' || player.hunter == null) return null;
  return Object.hasOwn(weapons, player.kit) ? weapons[player.kit] : null;
}

// Reuse the arena cuts in the HUD at a fixed pose and full light.
const portraits = new Map();
export function hunterPortrait(player, kits) {
  const mount = actorWeapon(player);
  if (!mount) return null;
  const kit = player.kit, tint = css(hunterTint(player, kits));
  const saved = portraits.get(kit);
  if (saved?.tint === tint) return saved.url;
  const art = layer => actorAssets[kit + '-' + layer].content;
  const hand = mount.mount === 'forearm' ? art('weapon') : actorAssets.forearm.content;
  const arm = `<g transform="translate(-2 11) rotate(32)">${actorAssets.sleeve.content}
    <g transform="translate(9 0) rotate(-54)">${hand}</g></g>`;
  const weapon = mount.mount === 'held' ? `<g transform="translate(8 11)">${art('weapon')}</g>` : '';
  const face = art('identity').replaceAll('fill="#fff"', `fill="${tint}"`);
  const pose = `${arm}<g transform="scale(1 -1)">${arm}</g>${weapon}${art('cloth')}${face}${art('face')}`;
  const url = data(svg(pose, '-25 -29 58 58', '', 3));
  portraits.set(kit, { tint, url });
  return url;
}

export function kitPortrait(id, kits) {
  const kit = kits.find(entry => entry.id === id);
  const player = { role: 'gladiator', kit: id, hunter: kit?.pursuit ? {} : null };
  const portrait = hunterPortrait(player, kits);
  if (portrait) return portrait;
  const costume = actorCostume(player);
  const tint = css(hunterTint(player, kits));
  const art = layer => actorAssets[`${costume}-${layer}`].content;
  const identity = art('identity').replaceAll('fill="#fff"', `fill="${tint}"`);
  return data(svg(art('cloth') + identity + art('face'), '-32.5 -32.5 65 65'));
}

export function contestantPortrait() {
  const { outfit, back, headwear } = contestantLook({});
  const layer = slot => actorAssets[`contestant-${slot.design}`].content.replaceAll('fill="#fff"', `fill="${css(slot.hue)}"`);
  const pose = layer(outfit) + layer(back) + layer(headwear) + actorAssets['contestant-face'].content;
  return data(svg(pose, '-32.5 -32.5 65 65'));
}

export function actorPenTier(zoom, marker) {
  const target = silhouetteWidth(zoom) / marker;
  for (let i = 1; i < pens.length; i++) {
    if (target < (pens[i - 1] + pens[i]) / 2) return String(pens[i - 1]);
  }
  return String(pens.at(-1));
}
