// Screen-space members of the art catalog. The 24-unit pictograms inherit
// their control's ink, including its disabled, warning and active states.
export const HUD_ICONS = Object.freeze({
  timer: 'M10 2h4m-2 0v3m6 2 2-2M12 5a8 8 0 1 1 0 16 8 8 0 1 1 0-16Zm0 4v4l3 2',
  'door-open': 'M4 21h16M6 21V5l9-3v19M15 6h4v10M11 13h.5',
  flag: 'M5 21V4l5-1 5 2 5-1v10l-5 1-5-2-5 1',
  maximize: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  minimize: 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6',
  'maximize-2': 'M5 19 19 5m-7 0h7v7M5 12v7h7',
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
