import { FEATURES } from '/map/tools/drawing.ts';

/** Paint one relinquished square with the Region Editor's purple hatch. */
const PITCH = 8, WIDTH = 1.2;

let hatchTile = null;
const hatchPatterns = new WeakMap();

function patternFor(ctx) {
  let pattern = hatchPatterns.get(ctx);
  if (pattern) return pattern;

  if (!hatchTile) {
    hatchTile = document.createElement('canvas');
    hatchTile.width = hatchTile.height = PITCH;
    const tileContext = hatchTile.getContext('2d');
    tileContext.strokeStyle = FEATURES.hatch.color;
    tileContext.lineWidth = WIDTH;
    tileContext.beginPath();
    const bleed = 1, tileEnd = PITCH + bleed;
    tileContext.moveTo(-bleed, tileEnd); tileContext.lineTo(tileEnd, -bleed);
    tileContext.moveTo(-bleed, bleed); tileContext.lineTo(bleed, -bleed);
    tileContext.moveTo(PITCH - bleed, tileEnd); tileContext.lineTo(tileEnd, PITCH - bleed);
    tileContext.stroke();
  }

  pattern = ctx.createPattern(hatchTile, 'repeat');
  if (pattern) hatchPatterns.set(ctx, pattern);
  return pattern;
}

export function paintRelinquishedCell(ctx, x, y, size) {
  ctx.save();
  ctx.fillStyle = FEATURES.relinquished.color + '40';
  ctx.fillRect(x, y, size, size);
  const pattern = patternFor(ctx);
  if (pattern) {
    ctx.fillStyle = pattern;
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();
}
