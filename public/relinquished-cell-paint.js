/** Paint one relinquished square with the Region Editor's purple hatch. */
const BACKGROUND = 0xb58cff, STROKE = 0xd7b8ff;
const PITCH = 8, WIDTH = 1.2;
const cssHex = color => '#' + color.toString(16).padStart(6, '0');

let hatchTile = null;
const hatchPatterns = new WeakMap();

function patternFor(ctx) {
  let pattern = hatchPatterns.get(ctx);
  if (pattern) return pattern;

  if (!hatchTile) {
    hatchTile = document.createElement('canvas');
    hatchTile.width = hatchTile.height = PITCH;
    const tileContext = hatchTile.getContext('2d');
    tileContext.strokeStyle = cssHex(STROKE);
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
  ctx.fillStyle = cssHex(BACKGROUND) + '40';
  ctx.fillRect(x, y, size, size);
  const pattern = patternFor(ctx);
  if (pattern) {
    ctx.fillStyle = pattern;
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();
}
