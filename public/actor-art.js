// Family 05 vector masters. Every costume uses the same local, forward-right
// coordinates; only the cloth is lit, while the white mask carries identity.
import { actorAssets } from './actor-art-catalog.js';

const costumes = ['contestant', 'warden', 'specter', 'striker'];
const svg = (content, viewBox, pen = 2.5) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><g stroke-width="${pen}" stroke-linejoin="round" stroke-linecap="round">${content}</g></svg>`;
const data = text => `data:image/svg+xml;base64,${btoa(text)}`;

export function loadActorArt(loader) {
  for (const name of costumes) {
    const cloth = actorAssets[`${name}-cloth`];
    for (const [tier, pen] of [['far', 1.25], ['near', 2.5]]) {
      loader.svg(`actor-${name}-cloth-${tier}`, data(svg(cloth.content, cloth.viewBox, pen)), { width: 130, height: 130 });
    }
    for (const layer of ['identity', 'face']) {
      const asset = actorAssets[`${name}-${layer}`];
      loader.svg(`actor-${name}-${layer}`, data(svg(asset.content, asset.viewBox)), { width: 130, height: 130 });
    }
  }
  for (const [tier, pen] of [['far', 1.25], ['near', 2.5]]) {
    loader.svg(`actor-sleeve-${tier}`, data(svg(actorAssets.sleeve.content, actorAssets.sleeve.viewBox, pen)), { width: 96, height: 64 });
    loader.svg(`actor-forearm-${tier}`, data(svg(actorAssets.forearm.content, actorAssets.forearm.viewBox, pen)), { width: 96, height: 64 });
  }
}

export function actorCostume(player) {
  if (player.role !== 'gladiator') return 'contestant';
  return costumes.includes(player.kit) && player.kit !== 'contestant' ? player.kit : 'warden';
}

export const actorPenTier = zoom => zoom <= .25 ? 'far' : 'near';
