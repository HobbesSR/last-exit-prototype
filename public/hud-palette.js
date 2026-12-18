import { css, G, mix, T, themeColors } from './palette.js';

// Surfaces follow the arena. Keep health, readiness and tool signals stable
// across districts, and derive the translucent overlays in CSS.
export function applyHudPalette(id) {
  const ink = themeColors(id);
  const white = 0xffffff;
  const panel = mix(ink.voidFill, ink.roof, 0.33);
  const roles = {
    panel, shadow: ink.voidFill, surface: mix(panel, ink.wall, 0.2),
    line: mix(panel, ink.wall, 0.54), rim: mix(ink.wall, white, 0.34),
    text: mix(ink.wall, white, 0.89), muted: mix(ink.wall, white, 0.58), white,
    active: mix(panel, T.toxicLime, 0.25), ready: mix(T.toxicLime, white, 0.28),
    selected: mix(panel, ink.roofRim, 0.19), gold: mix(G.prizeGold, white, 0.2),
    amber: G.sodiumAmber, cyan: mix(G.signalCyan, white, 0.45),
    shield: mix(T.electricTurquoise, white, 0.52),
    tool: mix(T.ultraviolet, white, 0.37), violet: mix(panel, T.ultraviolet, 0.2),
    cooldown: mix(panel, T.ultraviolet, 0.64), charged: mix(T.ultraviolet, white, 0.71),
    warning: mix(G.hazardRed, white, 0.38), health: 0xe5494f,
    critical: mix(G.hazardRed, white, 0.15), deep: mix(G.hazardRed, ink.voidFill, 0.33),
    bleed: 0xf9b6d1, burnt: 0x1f1714,
  };
  for (const [role, value] of Object.entries(roles)) {
    document.documentElement.style.setProperty(`--hud-${role}`, css(value));
  }
}
