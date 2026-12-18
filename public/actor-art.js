// Family 05 vector masters. Every costume uses the same local, forward-right
// coordinates. White masks carry the slot hues or the hunter's kit colour.
import { CONTESTANT_SLOTS } from './appearance.js';
import { silhouetteWidth } from './silhouette-pen.js';
import { actorAssets } from './actor-art-catalog.js';

const costumes = ['warden', 'specter', 'striker'];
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
const sheets = [...costumes.map(name => `${name}-cloth`), 'sleeve', 'forearm', ...contestantLayers].map(name => {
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
  return costumes.includes(player.kit) ? player.kit : 'warden';
}

export function actorPenTier(zoom, marker) {
  const target = silhouetteWidth(zoom) / marker;
  for (let i = 1; i < pens.length; i++) {
    if (target < (pens[i - 1] + pens[i]) / 2) return String(pens[i - 1]);
  }
  return String(pens.at(-1));
}
