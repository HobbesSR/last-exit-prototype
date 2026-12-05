import { canonicalAmmoFamily, canonicalWeaponType } from '/shared/equipment.ts';
import { SHIPPED_ITEMS } from '/shared/simulation/item-catalogue.ts';

// Every view of a pickup, on the ground, in a slot or as a reserve chip, uses the same centered 64 × 64 source,
// keyed by catalogue definition ID (29.4.1). Positions, counts and charge never change its pixels.
const ART_IDS = ['pistol', 'rifle', 'shotgun', 'smg', 'cell', 'medkit', 'bandage', 'shield', 'ammo-pistol', 'ammo-automatic', 'ammo-shotgun'];
export const PICKUP_ART = new Map(ART_IDS.map(id => [id, { texture: `pickup-${id}`, url: `/assets/pickup-${id}.svg` }]));

// Ground and slot records carry equipment tags; these resolve them to catalogue IDs.
const KIND_IDS = { med: 'medkit', shield: 'shield', cell: 'cell', bandage: 'bandage' };

/** The art for an ammo family's reserve, or undefined for an unknown family. */
export function ammoArt(family) {
  return PICKUP_ART.get(`ammo-${canonicalAmmoFamily(family)}`);
}

export function pickupArt(item) {
  if (!item) return undefined;
  const id = item.kind === 'weapon' ? canonicalWeaponType(item.weaponType ?? '')
    : item.kind === 'ammo' ? `ammo-${canonicalAmmoFamily(item.family ?? '')}`
    : Object.hasOwn(KIND_IDS, item.kind) ? KIND_IDS[item.kind] : undefined;
  if (!id || !Object.hasOwn(SHIPPED_ITEMS, id)) return undefined;
  const definition = SHIPPED_ITEMS[id];
  if ((definition.kind === 'weapon') !== (item.kind === 'weapon')) return undefined;
  return PICKUP_ART.get(id);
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
