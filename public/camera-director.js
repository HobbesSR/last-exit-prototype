import { playerZoom } from '/shared/view.ts';
import { modalOpen } from '/interface/modal.js';

// Where a directed camera points: replays, spectators and the dev view all share it. It frames the whole
// arena, a free view panned and zoomed by hand, or a followed player, shown in that player's sight
// unless fog is turned off. It never decides what a player's own camera does, and never touches a socket.

// Physical keys, as the input controller reads them, so a layout moves both the same way.
const PAN_KEYS = { KeyW: [0, -1], KeyA: [-1, 0], KeyS: [0, 1], KeyD: [1, 0], ArrowUp: [0, -1], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowRight: [1, 0] };
// Screen pixels a held pan key covers per second, whatever the zoom.
const PAN_SPEED = 900;
const MIN_ZOOM = 0.02, MAX_ZOOM = 2;
// A wheel step glides: this many milliseconds cover all but a third of what is left of it (#1742).
const GLIDE_MS = 70;
const clampZoom = zoom => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/**
 * `active()` says whether a directed view is showing, so keys only steer it then. `camera()` is where the
 * camera is right now ({ x, y, zoom }, x and y its centre), so a free view starts from what is on screen.
 * `getPosition(id)` supplies time-bounded replay history: null means not yet known; undefined uses
 * live positions collected by `observeState`. Position history never supplies a sight viewer.
 */
export function createCameraDirector({ getState, getSubject, getPosition, active, camera, onFollow = () => {}, onFog = () => {} }) {
  let followId = null, fog = true, view = null;
  /** The zoom a wheel step is still on its way to, and the world point it keeps in place. */
  let glide = null;
  const positions = new Map();
  const held = new Set();
  const subject = () => followId ? (getSubject ? getSubject(followId) : getState()?.players.find(p => p.id === followId)) || null : null;

  function setFollow(id) {
    // A glide's fixed point belongs to the view it began in.
    followId = id || null; glide = null;
    onFollow(subject(), followId, true);
  }
  /** Stop following, leaving the camera where it is at the zoom it has. */
  function free() {
    if (!followId) return;
    view = camera(); setFollow(null);
  }
  /** Move the view by a distance in world units; panning off a followed player frees it there. */
  function pan(dx, dy) {
    free();
    view ??= camera();
    view = { ...view, x: view.x + dx, y: view.y + dy };
  }
  /**
   * Zoom by a factor about a world point, which stays under the pointer. A follow keeps its centre. `step` glides
   * there, and another step on the way carries on from where this one was going.
   */
  function zoomAt(factor, point) {
    view ??= camera();
    glide = { zoom: clampZoom((glide?.zoom ?? view.zoom) * factor), point };
  }
  /** Advance the glide by `delta` ms, in equal ratios, and end on exactly the zoom asked for. */
  function stepGlide(delta) {
    if (!glide) return;
    const { zoom: target, point } = glide;
    let zoom = view.zoom * (target / view.zoom) ** (1 - Math.exp(-delta / GLIDE_MS));
    if (Math.abs(Math.log(target / zoom)) < 0.002) { zoom = target; glide = null; }
    const kept = view.zoom / zoom;
    view = followId ? { ...view, zoom } : { x: point.x + (view.x - point.x) * kept, y: point.y + (view.y - point.y) * kept, zoom };
  }
  function whole() { view = null; setFollow(null); }
  function setFog(value) { fog = !!value; onFog(fog, true); }
  function reset() {
    view = null; glide = null; followId = null; positions.clear(); held.clear(); fog = true;
    onFollow(null, null, false); onFog(fog, false);
  }
  function snapshot() { return { followId, fog, view: view && { ...view } }; }
  function restore(saved) {
    view = saved.view && { ...saved.view }; glide = null; positions.clear(); held.clear();
    followId = saved.followId || null; fog = !!saved.fog;
    onFollow(subject(), followId, false); onFog(fog, false);
  }
  function clearPosition() { positions.clear(); }
  function observeState(state) {
    for (const player of state.players) positions.set(player.id, { x: player.x, y: player.y });
  }

  /** Where the camera points this frame. `focus` is the eased eye on the followed player, if any. */
  function frame({ width, height, map, focus }) {
    if (followId) {
      const known = getPosition?.(followId);
      const position = focus || (known === undefined ? positions.get(followId) : known);
      // Their sight is cut to their own screen, so a fogged follow keeps their zoom exactly.
      if (position) return { x: position.x, y: position.y, zoom: fog || !view ? playerZoom(width, height) : view.zoom };
    } else if (view) return view;
    // The whole arena, which is also where a followed player not yet placed is looked for.
    return { x: map.width / 2, y: map.height / 2, zoom: Math.min((width - 40) / map.width, (height - 150) / map.height) };
  }
  /** Advance the zoom's glide and held pan keys by one frame of `delta` ms. A stall longer than a quarter second goes no further. */
  function step(delta) {
    if (!active()) return;
    delta = Math.min(delta, 250);
    stepGlide(delta);
    if (!held.size) return;
    let x = 0, y = 0;
    for (const key of held) { x += PAN_KEYS[key][0]; y += PAN_KEYS[key][1]; }
    const zoom = camera().zoom;
    if (x || y) pan(x * PAN_SPEED * delta / 1000 / zoom, y * PAN_SPEED * delta / 1000 / zoom);
  }

  const typing = event => event.target.closest?.('input, textarea, select') || modalOpen();
  addEventListener('keydown', event => {
    if (!active() || typing(event)) return;
    const key = event.code;
    if (PAN_KEYS[key]) { held.add(key); event.preventDefault(); }
    else if (event.repeat) return;
    else if (key === 'Escape') free();
    else if (key === 'KeyV') setFog(!fog);
    else if (key === 'Digit0' || key === 'Home') whole();
  });
  addEventListener('keyup', event => held.delete(event.code));
  addEventListener('blur', () => held.clear());

  return {
    followId: () => followId, subject, setFollow, free, pan, zoomAt, whole, reset, snapshot, restore, clearPosition, observeState, frame, step,
    /** Null also means an absent subject; the fog preference still determines the vision mode. */
    viewer: () => fog ? subject() : null,
    fog: () => fog, setFog,
  };
}
