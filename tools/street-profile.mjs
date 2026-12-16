// Inject before Phaser creates the WebGL 1 context. Track live level-zero
// texture payloads, including render targets outside the texture manager.
export function trackStreetTextures() {
  const proto = WebGLRenderingContext.prototype;
  const upload = proto.texImage2D;
  const remove = proto.deleteTexture;
  const contexts = new WeakMap();
  window.streetTextures = gl => contexts.get(gl);
  proto.texImage2D = function (...args) {
    upload.apply(this, args);
    if (!contexts.has(this)) contexts.set(this, { sizes: new Map(), bytes: 0, peak: 0, unsupported: 0 });
    const stats = contexts.get(this);
    const [target, level, format] = args;
    if (target !== this.TEXTURE_2D || level !== 0 || format !== this.RGBA || args.at(-2) !== this.UNSIGNED_BYTE) {
      stats.unsupported++;
      return;
    }
    const texture = this.getParameter(this.TEXTURE_BINDING_2D);
    const bytes = args.length === 6 ? args[5].width * args[5].height * 4 : args[3] * args[4] * 4;
    stats.bytes += bytes - (stats.sizes.get(texture) ?? 0);
    stats.sizes.set(texture, bytes);
    stats.peak = Math.max(stats.peak, stats.bytes);
  };
  proto.deleteTexture = function (texture) {
    const stats = contexts.get(this);
    if (stats?.sizes.has(texture)) {
      stats.bytes -= stats.sizes.get(texture);
      stats.sizes.delete(texture);
    }
    remove.call(this, texture);
  };
}

// Run in the page. Read completed queries after the pan to avoid stalling it.
export async function profileStreet() {
  const f = window.fixture;
  const gl = f.game.renderer.gl;
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null;
  const timer = gl.getExtension('EXT_disjoint_timer_query');
  if (!timer) throw new Error('WebGL 1 disjoint timer required for --profile-street');
  const stats = window.streetTextures(gl);
  const queries = [];
  gl.getParameter(timer.GPU_DISJOINT_EXT);
  for (let i = 0; i <= 100; i++) {
    f.camera.x = 8500 + 8 * Math.min(i, 100 - i);
    const query = timer.createQueryEXT();
    queries.push(query);
    f.game.events.once('prerender', () => timer.beginQueryEXT(timer.TIME_ELAPSED_EXT, query));
    await f.next();
    timer.endQueryEXT(timer.TIME_ELAPSED_EXT);
  }
  const deadline = performance.now() + 5000;
  while (!timer.getQueryObjectEXT(queries.at(-1), timer.QUERY_RESULT_AVAILABLE_EXT)) {
    if (performance.now() > deadline) throw new Error('GPU queries timed out');
    await f.next();
  }
  if (gl.getParameter(timer.GPU_DISJOINT_EXT)) throw new Error('Disjoint GPU sample');
  const ms = queries.map(query => {
    const ns = timer.getQueryObjectEXT(query, timer.QUERY_RESULT_EXT);
    timer.deleteQueryEXT(query);
    return ns / 1e6;
  });
  const { bytes, peak, unsupported } = stats;
  const sorted = ms.toSorted((a, b) => a - b);
  return { renderer, ms, median: sorted[50], p95: sorted[95], max: sorted[100], bytes, peak, unsupported, live: stats.sizes.size };
}
