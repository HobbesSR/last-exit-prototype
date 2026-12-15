// The SVG art compiler (#1695 A5, E1; 29.4.1 "SVG art"). One whitelist serves both the validator and the parser:
// a file the validator passes is a file the compiler reads, element for element. It runs without a DOM, so the
// client, the Node tests and the tools read art the same way.
//
// An SVG compiles to a tree of nodes in its own user units: each node keeps its id, its `data-*` attributes and,
// for a shape, its geometry flattened to polygons and polylines with every transform applied, plus its fill and
// stroke as palette roles. Drawers select parts by id, read parameters from part geometry, and draw the rest.
// Colours in the file are only the editor's preview: a painted shape must name its role with `data-role` (fill)
// and `data-stroke-role` (stroke), and `public/appearance.js` resolves the role (A6).

/** What the compiler reads; anything else in a file is an error naming the file and the element. */
export const SVG_WHITELIST = Object.freeze({
  elements: Object.freeze({
    svg: ['viewBox', 'width', 'height', 'version'],
    g: [],
    path: ['d'],
    rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
    circle: ['cx', 'cy', 'r'],
    ellipse: ['cx', 'cy', 'rx', 'ry'],
    line: ['x1', 'y1', 'x2', 'y2'],
    polyline: ['points'],
    polygon: ['points'],
  }),
  /** Presentation properties, as attributes or inside `style`. */
  paint: Object.freeze(['fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-linejoin', 'stroke-linecap', 'stroke-miterlimit', 'fill-rule', 'display']),
  /** Accepted on every element. */
  common: Object.freeze(['id', 'transform', 'style', 'class']),
  /** The `data-*` attributes drawers read (29.4.1 "SVG art"). */
  // Numbers with no picture are the binding's (`params`, the hybrid), never an SVG attribute.
  data: Object.freeze(['data-role', 'data-stroke-role', 'data-fit']),
  /** Editor bookkeeping: skipped with everything inside it. */
  ignoredElements: Object.freeze(['metadata', 'title', 'desc', 'sodipodi:namedview', 'inkscape:page', 'inkscape:perspective']),
  /** Editor attribute namespaces, skipped. */
  ignoredPrefixes: Object.freeze(['inkscape:', 'sodipodi:', 'xmlns', 'xml:']),
  /** Style properties an editor writes at their default, accepted only with that value. */
  tolerated: Object.freeze({ 'stroke-dasharray': ['none'], 'stroke-dashoffset': ['0'], 'paint-order': ['normal', 'fill markers stroke', 'stroke fill markers', 'markers stroke fill', 'stroke markers fill'],
    marker: ['none'], 'marker-start': ['none'], 'marker-mid': ['none'], 'marker-end': ['none'], 'vector-effect': ['none'] }),
});

const INHERITED = ['fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'stroke-linejoin', 'stroke-linecap', 'fill-rule', 'data-role', 'data-stroke-role'];

/** An art file the compiler refuses. `errors` name the file and each offending element. */
export class SvgArtError extends Error {
  constructor(file, errors) { super(`${file}: ${errors.join('; ')}`); this.file = file; this.errors = errors; }
}

// ---- XML ------------------------------------------------------------------------------------------------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENTITIES[e] ?? m);

/** Read the XML element tree: `{ name, attrs, children, line }`. Text, comments, declarations and processing instructions are dropped. */
function parseXml(text, report) {
  let i = 0, line = 1;
  const root = { name: '#document', attrs: {}, children: [], line: 1 };
  const stack = [root];
  const advance = to => { for (let k = i; k < to; k++) if (text.charCodeAt(k) === 10) line++; i = to; };
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) { advance(text.length); break; }
    advance(lt);
    if (text.startsWith('<!--', i)) { const end = text.indexOf('-->', i); advance(end < 0 ? text.length : end + 3); continue; }
    if (text.startsWith('<![CDATA[', i)) { report(`CDATA at line ${line} is not supported`); const end = text.indexOf(']]>', i); advance(end < 0 ? text.length : end + 3); continue; }
    if (text.startsWith('<?', i) || text.startsWith('<!', i)) { const end = text.indexOf('>', i); advance(end < 0 ? text.length : end + 1); continue; }
    if (text.startsWith('</', i)) {
      const end = text.indexOf('>', i), name = text.slice(i + 2, end).trim();
      const open = stack.pop();
      if (!open || open.name !== name) { report(`mismatched </${name}> at line ${line}`); return root; }
      advance(end + 1); continue;
    }
    const m = /^<([\w:.-]+)/.exec(text.slice(i, i + 200));
    if (!m) { report(`malformed tag at line ${line}`); return root; }
    const node = { name: m[1], attrs: {}, children: [], line };
    let k = i + m[0].length;
    const attr = /\s*([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')|\s*(\/?>)/y;
    for (;;) {
      attr.lastIndex = k;
      const a = attr.exec(text);
      if (!a) { report(`malformed attributes in <${node.name}> at line ${line}`); return root; }
      k = attr.lastIndex;
      if (a[5]) { advance(k); stack[stack.length - 1].children.push(node); if (a[5] === '>') stack.push(node); break; }
      node.attrs[a[1]] = decode(a[3] ?? a[4]);
    }
  }
  if (stack.length > 1) report(`<${stack[stack.length - 1].name}> is never closed`);
  return root;
}

// ---- Numbers, transforms and paths -----------------------------------------------------------------------

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
const numbers = s => (String(s).match(NUMBER) || []).map(Number);
const length = (v, fallback = 0) => { if (v === undefined) return fallback; const n = parseFloat(v); return Number.isFinite(n) ? n : NaN; };

const IDENTITY = [1, 0, 0, 1, 0, 0];
const multiply = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m, x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
/** The uniform scale a transform applies to a stroke's width. */
const strokeScale = m => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

function parseTransform(text, report) {
  let m = IDENTITY;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  const rest = text.replace(re, '').replace(/[\s,]/g, '');
  if (rest) report(`unsupported transform "${text}"`);
  for (const [, kind, args] of text.matchAll(re)) {
    const a = numbers(args);
    let t;
    if (kind === 'matrix' && a.length === 6) t = a;
    else if (kind === 'translate' && a.length >= 1) t = [1, 0, 0, 1, a[0], a[1] ?? 0];
    else if (kind === 'scale' && a.length >= 1) t = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
    else if (kind === 'rotate' && a.length >= 1) {
      const r = a[0] * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      t = [c, s, -s, c, 0, 0];
      if (a.length >= 3) t = multiply(multiply([1, 0, 0, 1, a[1], a[2]], t), [1, 0, 0, 1, -a[1], -a[2]]);
    } else if (kind === 'skewX' && a.length === 1) t = [1, 0, Math.tan(a[0] * Math.PI / 180), 1, 0, 0];
    else if (kind === 'skewY' && a.length === 1) t = [1, Math.tan(a[0] * Math.PI / 180), 0, 1, 0, 0];
    else { report(`malformed ${kind}(${args})`); continue; }
    m = multiply(m, t);
  }
  return m;
}

/** Segments for a curve whose control polygon is `span` units long: about one per 2 units, 4 to 32. */
const curveSteps = span => Math.max(4, Math.min(32, Math.ceil(span / 2)));

/** Flatten path data to subpaths of points in the path's own units. */
function flattenPath(d, report) {
  const tokens = String(d).match(/[MmLlHhVvCcSsQqTtAaZz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) || [];
  const subpaths = [];
  let i = 0, cmd = '', cur = { x: 0, y: 0 }, start = { x: 0, y: 0 }, prevControl = null, prevCmd = '', sub = null;
  const isCommand = t => /^[MmLlHhVvCcSsQqTtAaZz]$/.test(t);
  const num = () => { if (i >= tokens.length || isCommand(tokens[i])) throw new Error('missing number'); return +tokens[i++]; };
  // Arc flags may be written without separators ("a1 1 0 011 1"); split a run of 0/1 digits.
  const flag = () => {
    const t = tokens[i];
    if (t === undefined) throw new Error('missing flag');
    if (t === '0' || t === '1') { i++; return +t; }
    if (/^[01]/.test(t)) { tokens[i] = t.slice(1); return +t[0]; }
    throw new Error('bad arc flag');
  };
  const moveTo = p => { sub = { points: [p], closed: false }; subpaths.push(sub); start = p; };
  // A draw after a close starts a new subpath at the closed one's start, where the pen was before this command.
  let from = cur;
  const lineTo = p => { if (!sub) moveTo(from); sub.points.push(p); };
  try {
    while (i < tokens.length) {
      from = cur;
      if (isCommand(tokens[i])) cmd = tokens[i++];
      else if (!cmd) throw new Error(subpaths.length ? 'a number follows a close (Z) with no command' : 'path data must start with a command');
      const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
      const at = (x, y) => rel ? { x: cur.x + x, y: cur.y + y } : { x, y };
      let control = null;
      if (C === 'M') { const p = at(num(), num()); moveTo(p); cur = p; cmd = rel ? 'l' : 'L'; }
      else if (C === 'L') { cur = at(num(), num()); lineTo(cur); }
      else if (C === 'H') { const x = num(); cur = { x: rel ? cur.x + x : x, y: cur.y }; lineTo(cur); }
      else if (C === 'V') { const y = num(); cur = { x: cur.x, y: rel ? cur.y + y : y }; lineTo(cur); }
      // A close takes no numbers and never repeats implicitly: what follows it must be a command.
      else if (C === 'Z') { if (sub) { sub.closed = true; } cur = start; sub = null; cmd = ''; }
      else if (C === 'C' || C === 'S') {
        const c1 = C === 'C' ? at(num(), num()) : (prevControl && /[CS]/.test(prevCmd) ? { x: 2 * cur.x - prevControl.x, y: 2 * cur.y - prevControl.y } : cur);
        const c2 = at(num(), num()), p = at(num(), num());
        const span = Math.hypot(c1.x - cur.x, c1.y - cur.y) + Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(p.x - c2.x, p.y - c2.y);
        const n = curveSteps(span), p0 = cur;
        for (let s = 1; s <= n; s++) {
          const t = s / n, u = 1 - t;
          lineTo({ x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p.x, y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p.y });
        }
        cur = p; control = c2;
      } else if (C === 'Q' || C === 'T') {
        const c = C === 'Q' ? at(num(), num()) : (prevControl && /[QT]/.test(prevCmd) ? { x: 2 * cur.x - prevControl.x, y: 2 * cur.y - prevControl.y } : cur);
        const p = at(num(), num()), p0 = cur;
        const n = curveSteps(Math.hypot(c.x - p0.x, c.y - p0.y) + Math.hypot(p.x - c.x, p.y - c.y));
        for (let s = 1; s <= n; s++) { const t = s / n, u = 1 - t; lineTo({ x: u * u * p0.x + 2 * u * t * c.x + t * t * p.x, y: u * u * p0.y + 2 * u * t * c.y + t * t * p.y }); }
        cur = p; control = c;
      } else if (C === 'A') {
        const rx0 = Math.abs(num()), ry0 = Math.abs(num()), phi = num() * Math.PI / 180, large = flag(), sweep = flag(), p = at(num(), num());
        for (const q of arcPoints(cur, p, rx0, ry0, phi, large, sweep)) lineTo(q);
        cur = p;
      } else throw new Error(`unknown command ${cmd}`);
      prevControl = control; prevCmd = C;
    }
  } catch (e) { report(`path data: ${e.message}`); }
  return subpaths.filter(s => s.points.length > 1);
}

/** An elliptical arc (SVG implementation notes F.6) as points after its start. */
function arcPoints(p0, p, rx, ry, phi, large, sweep) {
  if (!rx || !ry) return [p];
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (p0.x - p.x) / 2, dy = (p0.y - p.y) / 2;
  const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
  const lambda = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1, den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cx1 = k * rx * y1 / ry, cy1 = -k * ry * x1 / rx;
  const cx = cos * cx1 - sin * cy1 + (p0.x + p.x) / 2, cy = sin * cx1 + cos * cy1 + (p0.y + p.y) / 2;
  const angle = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = curveSteps(Math.abs(dt) * Math.max(rx, ry)), out = [];
  for (let s = 1; s <= n; s++) {
    const t = t1 + dt * s / n, ex = rx * Math.cos(t), ey = ry * Math.sin(t);
    out.push(s === n ? p : { x: cos * ex - sin * ey + cx, y: sin * ex + cos * ey + cy });
  }
  return out;
}

const ellipsePoints = (cx, cy, rx, ry) => {
  const n = Math.max(16, Math.min(64, Math.ceil(Math.sqrt(Math.max(rx, ry)) * 6)));
  return Array.from({ length: n }, (_, i) => { const t = i / n * 2 * Math.PI; return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) }; });
};

function roundedRectPoints(x, y, w, h, rx, ry) {
  rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
  if (!rx || !ry) return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const out = [], n = Math.max(3, Math.min(12, Math.ceil(Math.sqrt(Math.max(rx, ry)) * 2)));
  const corner = (cx, cy, from) => { for (let i = 0; i <= n; i++) { const t = from + i / n * Math.PI / 2; out.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) }); } };
  corner(x + w - rx, y + ry, -Math.PI / 2); corner(x + w - rx, y + h - ry, 0); corner(x + rx, y + h - ry, Math.PI / 2); corner(x + rx, y + ry, Math.PI);
  return out;
}

// ---- Paint --------------------------------------------------------------------------------------------

const PAINT = /^(none|#[0-9a-f]{3}|#[0-9a-f]{6}|black|white|currentColor)$/i;

function parseStyle(style, report) {
  const out = {};
  for (const decl of style.split(';')) {
    const at = decl.indexOf(':');
    if (at < 0) { if (decl.trim()) report(`malformed style "${decl.trim()}"`); continue; }
    const key = decl.slice(0, at).trim(), value = decl.slice(at + 1).trim();
    if (SVG_WHITELIST.paint.includes(key)) out[key] = value;
    else if (SVG_WHITELIST.tolerated[key]?.includes(value)) continue;
    else if (key.startsWith('-inkscape-')) continue;
    else report(`unsupported style ${key}:${value}`);
  }
  return out;
}

// ---- Compile ------------------------------------------------------------------------------------------

/**
 * Compile one SVG. Returns `{ art, errors }`; `art` is null when the file cannot be read at all. A node is
 * `{ tag, id, data, children, shape? }`, where `data` holds its own `data-*` attributes (without the prefix,
 * camel-cased) and `shape` is `{ subpaths: [{ points, closed }], fill, stroke }` with fill `{ role, alpha }` and
 * stroke `{ role, width, alpha }` (or null), in the file's user units with every transform applied.
 */
export function compileSvgArt(text, file = 'svg') {
  const errors = [];
  let where = 'document';
  const report = message => errors.push(`${where}: ${message}`);
  const doc = parseXml(String(text), report);
  const svgs = doc.children.filter(c => c.name === 'svg');
  if (svgs.length !== 1 || doc.children.length !== 1) { errors.push('document: the file must hold exactly one <svg> root'); return { art: null, errors: errors.map(e => `${file} ${e}`) }; }
  const rootEl = svgs[0];
  const viewBox = numbers(rootEl.attrs.viewBox ?? '');
  if (viewBox.length !== 4 || !(viewBox[2] > 0 && viewBox[3] > 0)) errors.push('<svg>: needs a positive viewBox');
  const ids = new Set();

  function visit(el, matrix, inherited) {
    const label = el.attrs.id ? `#${el.attrs.id}` : `<${el.name}> at line ${el.line}`;
    where = label;
    const allowed = SVG_WHITELIST.elements[el.name];
    if (!allowed) { report(`unsupported element <${el.name}>`); return null; }
    if (el.attrs.id) { if (ids.has(el.attrs.id)) report('duplicate id'); ids.add(el.attrs.id); }
    const own = {}, data = {};
    for (const [key, value] of Object.entries(el.attrs)) {
      if (SVG_WHITELIST.ignoredPrefixes.some(p => key.startsWith(p))) continue;
      if (key.startsWith('data-')) {
        if (!SVG_WHITELIST.data.includes(key)) report(key === 'data-spacing'
          ? 'data-spacing is a binding parameter now: set `params.spacing` on the binding in public/art-catalog.js'
          : `unsupported attribute ${key}`);
        else data[key.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = value;
        if (key === 'data-role' || key === 'data-stroke-role') own[key] = value;
        continue;
      }
      if (allowed.includes(key) || SVG_WHITELIST.common.includes(key)) continue;
      if (SVG_WHITELIST.paint.includes(key)) { own[key] = value; continue; }
      report(`unsupported attribute ${key}`);
    }
    if (el.attrs.style) Object.assign(own, parseStyle(el.attrs.style, report));
    for (const key of ['fill', 'stroke']) if (own[key] !== undefined && !PAINT.test(own[key])) report(`unsupported ${key} "${own[key]}" (gradients and patterns are not read)`);
    const m = el.attrs.transform ? multiply(matrix, parseTransform(el.attrs.transform, report)) : matrix;
    const paint = { ...inherited };
    for (const key of INHERITED) if (own[key] !== undefined) paint[key] = own[key];
    const opacity = (inherited.opacity ?? 1) * (own.opacity !== undefined ? +own.opacity : 1);
    paint.opacity = opacity;
    const node = { tag: el.name, id: el.attrs.id ?? null, data, children: [], hidden: own.display === 'none' };
    if (el.name === 'g' || el.name === 'svg') {
      for (const child of el.children) {
        if (SVG_WHITELIST.ignoredElements.includes(child.name)) continue;
        if (child.name === 'defs') { if (child.children.length) { where = `<defs> at line ${child.line}`; report('definitions are not read'); } continue; }
        const c = visit(child, m, paint);
        if (c) node.children.push(c);
      }
      return node;
    }
    if (el.children.length) report(`<${el.name}> may not have children`);
    where = label;
    const a = el.attrs;
    let subpaths;
    if (el.name === 'path') subpaths = flattenPath(a.d ?? '', report);
    else if (el.name === 'rect') {
      const w = length(a.width), h = length(a.height);
      const rx = length(a.rx ?? a.ry, 0), ry = length(a.ry ?? a.rx, 0);
      if (!(w >= 0 && h >= 0)) report('rect needs a width and height');
      subpaths = [{ points: roundedRectPoints(length(a.x), length(a.y), w, h, rx, ry), closed: true }];
    } else if (el.name === 'circle') subpaths = [{ points: ellipsePoints(length(a.cx), length(a.cy), length(a.r), length(a.r)), closed: true }];
    else if (el.name === 'ellipse') subpaths = [{ points: ellipsePoints(length(a.cx), length(a.cy), length(a.rx), length(a.ry)), closed: true }];
    else if (el.name === 'line') subpaths = [{ points: [{ x: length(a.x1), y: length(a.y1) }, { x: length(a.x2), y: length(a.y2) }], closed: false }];
    else {
      const n = numbers(a.points ?? '');
      subpaths = [{ points: Array.from({ length: n.length >> 1 }, (_, i) => ({ x: n[2 * i], y: n[2 * i + 1] })), closed: el.name === 'polygon' }];
    }
    for (const s of subpaths) {
      s.points = s.points.map(p => apply(m, p.x, p.y));
      if (s.points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) report('geometry is not finite');
    }
    const fillPaint = paint.fill ?? '#000', strokePaint = paint.stroke ?? 'none';
    const fill = fillPaint !== 'none' && subpaths.some(s => s.points.length > 2) ? { role: paint['data-role'] ?? null, alpha: opacity * +(paint['fill-opacity'] ?? 1) } : null;
    const width = length(paint['stroke-width'], 1) * strokeScale(m);
    const stroke = strokePaint !== 'none' && width > 0 ? { role: paint['data-stroke-role'] ?? null, width, alpha: opacity * +(paint['stroke-opacity'] ?? 1) } : null;
    node.shape = { subpaths, fill, stroke };
    return node;
  }
  where = '<svg>';
  const root = visit(rootEl, IDENTITY, {});
  const art = root && { file, viewBox: { x: viewBox[0], y: viewBox[1], w: viewBox[2], h: viewBox[3] }, root };
  return { art, errors: errors.map(e => `${file} ${e}`) };
}

/** Compile, or throw an `SvgArtError` listing every problem. */
export function compileSvg(text, file) {
  const { art, errors } = compileSvgArt(text, file);
  if (errors.length || !art) throw new SvgArtError(file, errors.length ? errors : ['no art']);
  return art;
}

// ---- Reading compiled art -----------------------------------------------------------------------------

/** Every node beneath `node`, itself first. */
export function* nodesOf(node) {
  yield node;
  for (const child of node.children) yield* nodesOf(child);
}

/** The node with this id, or null. */
export function part(art, id) {
  for (const node of nodesOf(art.root)) if (node.id === id) return node;
  return null;
}

/** The nodes directly under `node` (or the root) that are shapes or groups, in document order. */
export const childrenOf = node => node.children;

/**
 * The bounds of a node's geometry, `{ x, y, w, h }`, or null when it has none. `strokes` adds half of each
 * stroke's width, for a drawing's record bound (A7).
 */
export function boundsOf(node, { strokes = false } = {}) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const n of nodesOf(node)) if (n.shape) {
    const pad = strokes && n.shape.stroke ? n.shape.stroke.width / 2 : 0;
    for (const s of n.shape.subpaths) for (const p of s.points) {
      left = Math.min(left, p.x - pad); right = Math.max(right, p.x + pad); top = Math.min(top, p.y - pad); bottom = Math.max(bottom, p.y + pad);
    }
  }
  return left === Infinity ? null : { x: left, y: top, w: right - left, h: bottom - top };
}

/** Every painted role in a node, for validation against the resolver. */
export function rolesOf(node) {
  const roles = new Set();
  for (const n of nodesOf(node)) if (n.shape) { if (n.shape.fill?.role) roles.add(n.shape.fill.role); if (n.shape.stroke?.role) roles.add(n.shape.stroke.role); }
  return roles;
}

/** Painted shapes in a node that name no role: each is an error, since a palette switch could not restyle it (A5). */
export function unroledShapes(node) {
  const out = [];
  for (const n of nodesOf(node)) if (n.shape && !n.hidden && ((n.shape.fill && !n.shape.fill.role) || (n.shape.stroke && !n.shape.stroke.role))) out.push(n.id ?? `<${n.tag}>`);
  return out;
}

/**
 * The drawable shapes of a node in paint order, skipping hidden nodes and any whose id is in `skip`
 * (parameter parts such as `footprint`, which are read, never drawn). Each item carries `{ node, shape, path }`,
 * where `path` lists the ids of the groups it lies in, nearest last.
 */
export function shapesOf(node, skip = new Set(), path = []) {
  const out = [];
  if (node.hidden || (node.id && skip.has(node.id))) return out;
  if (node.shape) out.push({ node, shape: node.shape, path });
  const inner = node.id ? [...path, node.id] : path;
  for (const child of node.children) out.push(...shapesOf(child, skip, inner));
  return out;
}

/**
 * Draw shapes into a recorder or Graphics. `color(role)` resolves each role, `map(p)` places each point (an item's
 * own `map` wins). For visible paint, `fillColor(role)` can override the fill resolver and
 * `strokeWidth(stroke)` can replace the scaled width for role-sensitive runs.
 * `strokeScale` scales stroke widths (1 keeps the authored width in world units). `alpha` multiplies every
 * shape's own alpha. `silhouette` fills every shape, filled or stroked, in one colour, for a shadow.
 */
export function drawShapes(g, items, { color, fillColor = color, strokeWidth, map = p => p, alpha = 1, strokeScale: widthScale = 1, silhouette = null }) {
  for (const { shape, map: own } of items) {
    const place = own ?? map;
    if (silhouette !== null) {
      if (shape.fill) { g.fillStyle(silhouette, 1); for (const s of shape.subpaths) if (s.points.length > 2) g.fillPoints(s.points.map(place), true); }
      if (shape.stroke) { g.lineStyle(shape.stroke.width * widthScale, silhouette, 1); for (const s of shape.subpaths) g.strokePoints(s.points.map(place), s.closed); }
      continue;
    }
    if (shape.fill) {
      g.fillStyle(fillColor(shape.fill.role), shape.fill.alpha * alpha);
      for (const s of shape.subpaths) if (s.points.length > 2) g.fillPoints(s.points.map(place), true);
    }
    if (shape.stroke) {
      const width = strokeWidth ? strokeWidth(shape.stroke) : shape.stroke.width * widthScale;
      g.lineStyle(width, color(shape.stroke.role), shape.stroke.alpha * alpha);
      for (const s of shape.subpaths) g.strokePoints(s.points.map(place), s.closed);
    }
  }
}
