// Screen-space members of the art catalog. The 24-unit pictograms inherit
// their control's ink, including its disabled, warning and active states.
export const HUD_ICONS = Object.freeze({
  // Twelve one-ink silhouettes at the same 24-unit scale as the touch controls.
  'pyromaniac-weapon': 'M7 20C1 14 9 10 8 6l3 2 2-6c0 6 10 10 4 18M10 21q-2-4 3-8l2 6-2 2z',
  'pyromaniac-skill': 'M13 4 4 13l7 1 1 7 9-9V3zM5 16l-3 3m6-2-4 5M15 8l1 1',
  'pyromaniac-ultimate': 'M4 17a9 9 0 0 1 10-14l-2 4 7-1M20 8a9 9 0 0 1-10 13l2-4-7 1M9 14l4-5 2 5z',
  'frost-weapon': 'M2 16l6-4 4 4-4 6zM8 8l2-5m1 8 3-3m2 7 5-2M18 2v7m-3-5 6 3m-6 0 6-3M4 9l1-3m10 14 3-1',
  'frost-skill': 'M3 18l3 3m-1-6 9-9 7-3-3 7-9 9zM8 16 21 3M4 11l5-5m5 14 5-5',
  'frost-ultimate': 'M3 19 9 4l3 4 3-4 6 15-9-5zM6 22l6-4 6 4',
  'hook-weapon': 'M3 6h14v4H3zM3 11h14v4H3zM5 16l-2 5h5l2-5M20 5l2-2m-2 8h2m-2 5 2 2',
  'hook-skill': 'M13 7a2.5 2.5 0 1 1 0-5 2.5 2.5 0 1 1 0 5Zm0 0v10a5 5 0 0 1-10 0v-5l4 3M17 10h4m-4 4h2',
  'hook-ultimate': 'M5 5H3v14h2zm14 0h2v14h-2zM7 7h10v10H7zM10 7l-2 10m6-10-2 10m5-9-1 9M12 17v5',
  'brawler-weapon': 'M4 13V7l4-2 2 1 3-3 3 1 4 4-1 6-5 6H8zM4 13l5-1 2-3 4 3m-5-6 2 2M7 18l9-1',
  'brawler-skill': 'M2 9h10V4l10 8-10 8v-5H6M2 12h6m-6 4h1',
  'brawler-ultimate': 'm2 6 5 6-5 6m6-14 6 8-6 8m7-17 7 9-7 9',
  timer: 'M10 2h4m-2 0v3m6 2 2-2M12 5a8 8 0 1 1 0 16 8 8 0 1 1 0-16Zm0 4v4l3 2',
  'door-open': 'M4 21h16M6 21V5l9-3v19M15 6h4v10M11 13h.5',
  flag: 'M5 21V4l5-1 5 2 5-1v10l-5 1-5-2-5 1',
  maximize: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  minimize: 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  pause: 'M6 4h3v16H6zM15 4h3v16h-3z',
  'triangle-alert': 'M12 3 2 21h20ZM12 10v4m0 3v.2',
  'rotate-ccw': 'M3 4v7h7M3 11a9 9 0 1 1 2 7',
  play: 'M6 3v18l15-9z',
  'key-round': 'M4 20v-4l7-7a5 5 0 1 1 4 4l-3 3H9v3z',
  crosshair: 'M12 5a7 7 0 1 1 0 14 7 7 0 0 1 0-14ZM12 2v6m0 8v6M2 12h6m8 0h6',
  wind: 'M3 8h10a3 3 0 1 0-3-3M5 12h14a2 2 0 1 0-2-2M3 16h10a3 3 0 1 1-3 3',
  hand: 'M8 14V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v8l-4 6H9l-6-9q-1-4 2-2Z',
  footprints: 'M4 12Q2 4 7 3q4 0 3 8zm1 4 5-1v3q-4 3-5-2ZM14 14q-1-8 3-8 5 1 3 9zm0 4 5 1q-1 5-5 2z',
  move: 'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  x: 'M5 5l14 14M5 19 19 5',
  eye: 'M2 12Q12-3 22 12 12 27 2 12ZM12 9a3 3 0 1 1 0 6 3 3 0 1 1 0-6Z',
  wrench: 'M13 4l-2 5-9 9 4 4 9-9q8 1 7-8l-5 5-3-3 5-5Z',
  user: 'M12 3a4 4 0 1 1 0 8 4 4 0 1 1 0-8ZM4 21v-3l4-3h8l4 3v3Z',
});

export const HUD_PORTRAITS = Object.freeze({
  contestant: '/assets/contestant.svg',
  gladiator: '/assets/warden.svg',
});

// Percentage geometry lets the same drawing fit a flexible touch slot or an
// ammo count of any width. CSS supplies state roles, including weaponTier.
export const HUD_FRAME = `<svg class="hud-frame" aria-hidden="true">
  <rect width="100%" height="100%" rx="5" fill="var(--frame-fill)" fill-opacity="var(--frame-opacity, .94)"
    stroke="var(--frame-line)" stroke-width="var(--frame-weight, 2)" stroke-dasharray="var(--frame-dash, none)"/>
  <rect x="8%" y="1" width="84%" height="3" rx="1" fill="var(--weapon-tier-colour, transparent)"/>
</svg>`.replace(/>\s+</g, '><');
