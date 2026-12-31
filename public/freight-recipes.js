// Freight's pressed sheet and corner fittings, in world units (11.2's 40-unit metre).
// Profiles run along the load. Depth is measured inward from its straight solid boundary.
export const FREIGHT = Object.freeze({
  pitch: 24,
  end: 12,
  wallDepth: 3,
  wallMaxThickness: 24,
  // Untagged shipping-container-1 bodies on the game's 48-unit cells, excluding their 0.05-cell inset.
  // Keep these exact so ordinary crates and machines retain their own drawing.
  sealedBodies: [{ length: 475.2, width: 187.2 }, { length: 955.2, width: 187.2 }],
  profile: [[0, 0], [0.2, 0], [0.35, 1], [0.65, 1], [0.8, 0], [1, 0]],
  roof: { inset: 8, depth: 2, width: 1.5, alpha: 0.45, ribInset: 16, ribWidth: 1.5, ribAlpha: 0.24 },
  casting: { inset: 5, length: 10, width: 8, alpha: 0.45 },
});
