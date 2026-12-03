import { SHIPPED_ITEMS } from '/shared/simulation/item-catalogue.ts';

// Both views use the same centered 64 × 64 source. Positions and charge never change its pixels.
export const PICKUP_ART = new Map([
  ['pistol', { texture: 'pickup-pistol', url: '/assets/pickup-pistol.svg' }],
  ['rifle', { texture: 'pickup-rifle', url: '/assets/pickup-rifle.svg' }],
  ['smg', { texture: 'pickup-smg', url: '/assets/pickup-smg.svg' }],
  ['cell', { texture: 'pickup-cell', url: '/assets/pickup-cell.svg' }],
]);

export function pickupArt(item) {
  if (!item) return undefined;
  const tag = item.kind === 'weapon' ? item.weaponType : item.kind;
  if (!Object.hasOwn(SHIPPED_ITEMS, tag)) return undefined;
  const definition = SHIPPED_ITEMS[tag];
  if (item.kind === 'weapon' ? definition.kind !== 'weapon' : item.kind !== 'cell') return undefined;
  return PICKUP_ART.get(definition.id);
}

// The visible set changes with camera and sight. Reuse images by draw order, and keep
// the texture keys independent of item IDs, body pose, and charge.
export class PickupImages {
  constructor(scene, layer) {
    this.scene = scene;
    this.layer = layer;
    this.images = [];
    this.used = 0;
  }

  begin() { this.used = 0; }

  draw(item, x, y) {
    const art = pickupArt(item);
    if (!art || !this.scene.textures.exists(art.texture)) return false;
    let image = this.images[this.used];
    if (!image) {
      image = this.scene.add.image(x, y, art.texture).setDisplaySize(24, 24);
      this.images.push(image);
      this.layer.add(image);
    } else if (image.texture.key !== art.texture) image.setTexture(art.texture);
    image.setPosition(x, y).setVisible(true);
    this.used++;
    return true;
  }

  end() {
    for (let i = this.used; i < this.images.length && this.images[i].visible; i++) this.images[i].setVisible(false);
    this.layer.setVisible(this.used > 0);
  }

  reset() {
    for (const image of this.images) image.destroy();
    this.images.length = 0;
    this.used = 0;
  }
}
