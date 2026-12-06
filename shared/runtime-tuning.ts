// Build-wide defaults. Values that vary by match content live in MatchContent.
export const bloodTuning = Object.freeze({
  flight: Object.freeze({
    flightTicks: 4,
    nearDistance: 20,
    farDistance: 44,
    arcRadians: Math.PI / 2,
  }),
  death: Object.freeze({
    lifetime: 1200,
    count: 8,
    flightTicks: 6,
    nearDistance: 16,
    farDistance: 56,
    minFullness: 0.4,
    maxFullness: 1.0,
  }),
  ageSteps: 8,
});

// Bleed drain tuning (#1566, #1620): opt-in via content-bleed-2 until content-19 adopts it.
export const bleedTuning = Object.freeze({
  share: 0.15,
  floor: 2,
});
