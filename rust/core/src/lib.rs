//! The simulation core (docs/27), built natively for `cargo test` and to `wasm32-unknown-unknown`
//! as the one module Node and the browser both load (`shared/core.ts`).
//!
//! The WASM module uses plain exports, not wasm-bindgen: the adapter passes flat typed buffers in
//! WASM memory (docs/27, rule 1), so there is no generated JavaScript glue to keep in step.

pub mod collision;
pub mod discovery;
mod floor_drag;
mod grid;
pub mod layout;
mod math;
mod navigation;
pub mod physics;
mod runtime_map;
pub mod runtime_navigation;
pub mod sight;
pub mod swept;
pub mod tick;

use std::alloc::{Layout, alloc, dealloc};
use std::slice;

/// Writes the boundary's description (`layout::Boundary::json`, UTF-8) into `out` when it fits `capacity`, and returns its
/// length. `tools/build-core.mjs` generates the TypeScript half from it; nothing calls it at run time.
///
/// # Safety
/// `out` points at `capacity` writable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn layout_describe(out: *mut u8, capacity: usize) -> usize {
    let json = tick::codec::boundary().json();
    if json.len() <= capacity {
        // SAFETY: the caller's contract.
        unsafe { slice::from_raw_parts_mut(out, json.len()) }.copy_from_slice(json.as_bytes());
    }
    json.len()
}

/// The loot draw a container makes (`tick::loot::draw_loot`), exported for tests/loot-containers.test.js's parity check
/// against `drawLoot` only: the index of the drawn definition in authored catalogue order, -1 for none, -2 for words that do not
/// decode (`tick::codec::loot_draw`).
///
/// # Safety
/// `words` points at `len` `f64` words.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn loot_draw(words: *const f64, len: usize) -> f64 {
    // SAFETY: the caller's contract.
    tick::codec::loot_draw(unsafe { items(words, len) })
}

// The math, exported per scalar for the parity check against shared/math.ts only. The crate's
// math serves Rust callers; JavaScript keeps shared/math.ts (docs/27, "Port order").

#[unsafe(no_mangle)]
pub extern "C" fn math_sin(x: f64) -> f64 {
    math::sin(x)
}

#[unsafe(no_mangle)]
pub extern "C" fn math_cos(x: f64) -> f64 {
    math::cos(x)
}

#[unsafe(no_mangle)]
pub extern "C" fn math_atan(x: f64) -> f64 {
    math::atan(x)
}

#[unsafe(no_mangle)]
pub extern "C" fn math_atan2(y: f64, x: f64) -> f64 {
    math::atan2(y, x)
}

#[unsafe(no_mangle)]
pub extern "C" fn math_hypot(x: f64, y: f64) -> f64 {
    math::hypot(x, y)
}

// The flat-buffer adapter (docs/27, rule 1). JavaScript allocates a buffer in WASM memory, writes
// typed arrays into it and passes the pointer; results stay in memory the core owns, which
// JavaScript reads through views. Any call that allocates may grow the memory and detach the old
// `memory.buffer`, so the adapter makes its views after each call, never before.

/// Every buffer is 8-byte aligned, so it can hold `f64`s.
fn buffer_layout(bytes: usize) -> Layout {
    Layout::from_size_align(bytes.max(1), 8).expect("a buffer size within the address space")
}

/// Allocates `bytes` of WASM memory for JavaScript to fill.
#[unsafe(no_mangle)]
pub extern "C" fn core_alloc(bytes: usize) -> *mut u8 {
    // SAFETY: the layout has a nonzero size.
    unsafe { alloc(buffer_layout(bytes)) }
}

/// Frees a buffer `core_alloc` returned.
///
/// # Safety
/// `ptr` came from `core_alloc(bytes)` with the same `bytes`, and is freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_free(ptr: *mut u8, bytes: usize) {
    // SAFETY: the caller's contract.
    unsafe { dealloc(ptr, buffer_layout(bytes)) }
}

/// Reads `len` items at `ptr`, treating a null or empty buffer as empty.
///
/// # Safety
/// `ptr` points at `len` initialised items, or `len` is zero.
unsafe fn items<'a, T>(ptr: *const T, len: usize) -> &'a [T] {
    if len == 0 || ptr.is_null() {
        &[]
    } else {
        // SAFETY: the caller's contract.
        unsafe { slice::from_raw_parts(ptr, len) }
    }
}

/// Builds a sight index from `segment_count` edges (`[ax, ay, bx, by]`, `f64`) and a grid of
/// `grid_len` `i32` words (`sight::Grid`), with the see-through obstacles' `through_count` edges,
/// `obstacle_count + 1` offsets (`u32`) giving each one's edges, and their grid. The core copies
/// every buffer; the caller may free them.
///
/// # Safety
/// The pointers hold `segment_count * 4`, `grid_len`, `through_count * 4`, `obstacle_count + 1`
/// and `through_grid_len` items.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn sight_index_new(
    segments: *const f64,
    segment_count: usize,
    grid: *const i32,
    grid_len: usize,
    through: *const f64,
    through_count: usize,
    through_offsets: *const u32,
    obstacle_count: usize,
    through_grid: *const i32,
    through_grid_len: usize,
) -> *mut sight::SightIndex {
    // SAFETY: the caller's contract.
    let index = unsafe {
        sight::SightIndex::new(
            items(segments, segment_count * 4),
            items(grid, grid_len),
            items(through, through_count * 4),
            items(through_offsets, obstacle_count + 1),
            items(through_grid, through_grid_len),
        )
    };
    Box::into_raw(Box::new(index))
}

/// # Safety
/// `index` came from `sight_index_new` and is freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sight_index_free(index: *mut sight::SightIndex) {
    // SAFETY: the caller's contract.
    drop(unsafe { Box::from_raw(index) });
}

/// The last polygon's points, `x, y, angle, length` as `f64`, valid until the next call that
/// allocates.
///
/// # Safety
/// `index` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sight_index_points(index: *const sight::SightIndex) -> *const f64 {
    // SAFETY: the caller's contract.
    unsafe { (*index).points().as_ptr() }
}

/// How many ray-edge tests the last polygon made.
///
/// # Safety
/// `index` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sight_index_tests(index: *const sight::SightIndex) -> u32 {
    // SAFETY: the caller's contract.
    unsafe { (*index).tests() }
}

/// Builds a gate set: `edge_count` edges (`f64`), `gate_count + 1` offsets (`u32`) giving each
/// gate's edges, each gate's box (`x, y, w, h`, `f64`), and a grid of gate indices. All gates start
/// closed.
///
/// # Safety
/// The pointers hold `edge_count * 4`, `gate_count + 1`, `gate_count * 4` and `grid_len` items.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gate_set_new(
    edges: *const f64,
    edge_count: usize,
    offsets: *const u32,
    gate_count: usize,
    boxes: *const f64,
    grid: *const i32,
    grid_len: usize,
) -> *mut sight::GateSet {
    // SAFETY: the caller's contract.
    let (edges, offsets, boxes, grid) = unsafe {
        (
            items(edges, edge_count * 4),
            items(offsets, gate_count + 1),
            items(boxes, gate_count * 4),
            items(grid, grid_len),
        )
    };
    Box::into_raw(Box::new(sight::GateSet::new(edges, offsets, boxes, grid)))
}

/// # Safety
/// `gates` came from `gate_set_new` and is freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gate_set_free(gates: *mut sight::GateSet) {
    // SAFETY: the caller's contract.
    drop(unsafe { Box::from_raw(gates) });
}

/// The open mask, one byte per gate, nonzero where open: a game's doors' state (#1214 stage 6a), which JavaScript
/// writes once when the game is made and between ticks; for a map no game owns, before each call.
///
/// # Safety
/// `gates` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gate_set_open(gates: *mut sight::GateSet) -> *mut u8 {
    // SAFETY: the caller's contract.
    unsafe { (*gates).open.as_mut_ptr() }
}

/// The lock mask, one byte per gate (`GateSet::locked`), written as the open mask is.
/// # Safety
/// `gates` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gate_set_locked(gates: *mut sight::GateSet) -> *mut u8 {
    // SAFETY: the caller's contract.
    unsafe { (*gates).locked.as_mut_ptr() }
}

/// `visibilityPolygon` from `(x, y)` within `radius`; returns the point count. The points are at
/// `sight_index_points(index)`.
///
/// # Safety
/// `index` and `gates` are live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn visibility_polygon(
    index: *mut sight::SightIndex,
    gates: *mut sight::GateSet,
    x: f64,
    y: f64,
    radius: f64,
) -> usize {
    // SAFETY: the caller's contract.
    unsafe { sight::visibility_polygon(&mut *index, &mut *gates, x, y, radius) }
}

/// A map's cover index and the output of its most recent fog query.
pub struct FogQuery {
    covers: discovery::Covers,
    output: Vec<f64>,
}

/// Builds a fog query from the cover rows: roofs, fallback buildings and tree crowns.
///
/// # Safety
/// The pointers hold `roof_words`, `building_count * 5` and `crown_count * 4` doubles.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fog_query_new(
    roofs: *const f64,
    roof_words: usize,
    buildings: *const f64,
    building_count: usize,
    crowns: *const f64,
    crown_count: usize,
) -> *mut FogQuery {
    // SAFETY: the caller's contract.
    let covers = unsafe {
        discovery::Covers::new(
            items(roofs, roof_words),
            items(buildings, building_count * 5),
            items(crowns, crown_count * 4),
        )
    };
    Box::into_raw(Box::new(FogQuery {
        covers,
        output: Vec::new(),
    }))
}

/// # Safety
/// `query` came from `fog_query_new` and is freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fog_query_free(query: *mut FogQuery) {
    // SAFETY: the caller's contract.
    drop(unsafe { Box::from_raw(query) });
}

/// Returns eye roof, cast point count, ray tests, then a word per point,
/// followed by any newly cast polygon's flat `x, y, angle, length` rows. In a point's word bit 0
/// marks concealment by a crown, bit 1 geometric illumination, and the bits above hold one more than
/// the roof over the point, or 0 with none: whether that roof hides it is the caller's to decide.
/// The result stays valid until the next query or free.
/// If `index` is null, the supplied polygon is used instead of casting one.
///
/// # Safety
/// `query` is live. If `index` is non-null it and both gate sets are live. The point and
/// polygon buffers hold `count * 2` and `polygon_count * 4` doubles respectively.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn fog_query_run(
    query: *mut FogQuery,
    index: *mut sight::SightIndex,
    outdoor_gates: *mut sight::GateSet,
    indoor_gates: *mut sight::GateSet,
    eye_x: f64,
    eye_y: f64,
    outdoor_radius: f64,
    indoor_radius: f64,
    xy: *const f64,
    count: usize,
    polygon: *const f64,
    polygon_count: usize,
) -> *const f64 {
    // SAFETY: the caller's contract.
    let (query, points, supplied_polygon) = unsafe {
        (
            &mut *query,
            items(xy, count * 2),
            items(polygon, polygon_count * 4),
        )
    };
    let eye_roof = query.covers.roof_at(eye_x, eye_y);
    let (polygon, tests) = if index.is_null() {
        (supplied_polygon, 0)
    } else {
        // SAFETY: a supplied index and both gate sets are live.
        let index = unsafe { &mut *index };
        let (gates, radius) = if eye_roof.is_some() {
            (indoor_gates, indoor_radius)
        } else {
            (outdoor_gates, outdoor_radius)
        };
        // SAFETY: the selected gate set is live.
        sight::visibility_polygon(index, unsafe { &mut *gates }, eye_x, eye_y, radius);
        (index.points(), index.tests())
    };
    query.output.clear();
    let cast_polygon = if index.is_null() { &[] } else { polygon };
    query.output.reserve(3 + count + cast_polygon.len());
    query.output.extend_from_slice(&[
        eye_roof.map_or(-1.0, f64::from),
        (cast_polygon.len() / 4) as f64,
        f64::from(tests),
    ]);
    for point in points.as_chunks::<2>().0 {
        let concealed = query.covers.conceals([eye_x, eye_y], [point[0], point[1]]);
        let lit = discovery::lit_point(polygon, eye_x, eye_y, point[0], point[1]);
        let roof = query
            .covers
            .roof_at(point[0], point[1])
            .map_or(0, |id| id + 1);
        let word = u32::from(concealed) | (u32::from(lit) << 1) | (roof << 2);
        query.output.push(f64::from(word));
    }
    query.output.extend_from_slice(cast_polygon);
    query.output.as_ptr()
}

// Collision (`collision::CollisionMap`, #1233): a map's playable cells and colliders, uploaded once,
// queried with the map's sight index and gate set. Answers are scalars, so nothing is left in memory.

/// Builds a collision map (`collision::CollisionMap::new`). The core copies every buffer.
///
/// # Safety
/// The pointers hold 5, `cell_count`, `collider_words`, `collider_count + 1` and `grid_len` items.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn collision_map_new(
    constants: *const f64,
    occupied: *const u8,
    cell_count: usize,
    colliders: *const f64,
    collider_words: usize,
    offsets: *const u32,
    collider_count: usize,
    grid: *const i32,
    grid_len: usize,
) -> *mut collision::CollisionMap {
    // SAFETY: the caller's contract.
    let map = unsafe {
        collision::CollisionMap::new(
            items(constants, 5),
            items(occupied, cell_count),
            items(colliders, collider_words),
            items(offsets, collider_count + 1),
            items(grid, grid_len),
        )
    };
    Box::into_raw(Box::new(map))
}

/// # Safety
/// `map` came from `collision_map_new` and is freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn collision_map_free(map: *mut collision::CollisionMap) {
    // SAFETY: the caller's contract.
    drop(unsafe { Box::from_raw(map) });
}

/// `canOccupy` (`collision::can_occupy`): 1 when clear. `flags` bit 1 ignores the gates, bit 2 is
/// a projectile's test, which passes see-through obstacles.
///
/// # Safety
/// `map` and `gates` are live, and `gates` is the map's gate set with its open mask written.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn can_occupy(
    map: *mut collision::CollisionMap,
    gates: *mut sight::GateSet,
    x: f64,
    y: f64,
    radius: f64,
    flags: u32,
) -> u32 {
    // SAFETY: the caller's contract.
    let (map, gates) = unsafe { (&mut *map, &mut *gates) };
    u32::from(collision::can_occupy(
        map,
        gates,
        x,
        y,
        radius,
        flags & 1 != 0,
        flags & 2 != 0,
    ))
}

/// `insideMap` over the uploaded cells: 1 when the disk lies wholly on playable ground.
///
/// # Safety
/// `map` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn collision_inside(
    map: *const collision::CollisionMap,
    x: f64,
    y: f64,
    radius: f64,
) -> u32 {
    // SAFETY: the caller's contract.
    u32::from(unsafe { (*map).inside(x, y, radius) })
}

/// Collider `i`'s disk test, for the parity check against `diskPenetration`: its depth, or -1.
///
/// # Safety
/// `map` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn collision_depth(
    map: *const collision::CollisionMap,
    i: usize,
    x: f64,
    y: f64,
    radius: f64,
) -> f64 {
    // SAFETY: the caller's contract.
    unsafe { (*map).depth(i, x, y, radius) }
}

/// `lineClear` from `(ax, ay)` to `(bx, by)`: the ray-edge tests made, doubled, plus 1 when clear.
/// A gate the caller ignores is written open in the mask.
///
/// # Safety
/// `index` and `gates` are live, and `gates` has its open mask written.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn line_clear(
    index: *const sight::SightIndex,
    gates: *const sight::GateSet,
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
) -> u32 {
    // SAFETY: the caller's contract.
    let (clear, tests) = unsafe { collision::line_clear(&*index, &*gates, (ax, ay), (bx, by)) };
    tests << 1 | u32::from(clear)
}

/// `reachClear`, answered as `line_clear` is.
///
/// # Safety
/// As `line_clear`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn reach_clear(
    index: *const sight::SightIndex,
    gates: *const sight::GateSet,
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
) -> u32 {
    // SAFETY: the caller's contract.
    let (clear, tests) = unsafe { collision::reach_clear(&*index, &*gates, (ax, ay), (bx, by)) };
    tests << 1 | u32::from(clear)
}

// Discovery (`discovery::DiscoveryMap`), driven by `shared/discovery.ts` (#1210). A map is a
// handle, uploaded once; each sample is one call over the map's input buffer, and its result is
// left in the map's output buffer.

/// Builds a discovery map (`discovery::DiscoveryMap::new`). The core copies every buffer.
///
/// # Safety
/// The pointers hold 6, `cell_count`, `landmark_count * 3`, `roof_words`,
/// `building_count * 5` and `crown_count * 4` items.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn discovery_map_new(
    constants: *const f64,
    inside: *const u8,
    cell_count: usize,
    landmarks: *const f64,
    landmark_count: usize,
    roofs: *const f64,
    roof_words: usize,
    buildings: *const f64,
    building_count: usize,
    crowns: *const f64,
    crown_count: usize,
) -> *mut discovery::DiscoveryMap {
    // SAFETY: the caller's contract.
    let map = unsafe {
        discovery::DiscoveryMap::new(
            items(constants, 6),
            items(inside, cell_count),
            items(landmarks, landmark_count * 3),
            items(roofs, roof_words),
            items(buildings, building_count * 5),
            items(crowns, crown_count * 4),
        )
    };
    Box::into_raw(Box::new(map))
}

/// # Safety
/// `map` came from `discovery_map_new` and is freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn discovery_map_free(map: *mut discovery::DiscoveryMap) {
    // SAFETY: the caller's contract.
    drop(unsafe { Box::from_raw(map) });
}

/// The sample's input buffer, resized to `len` `f64`s (`discovery::DiscoveryMap::input`).
///
/// # Safety
/// `map` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn discovery_input(
    map: *mut discovery::DiscoveryMap,
    len: usize,
) -> *mut f64 {
    // SAFETY: the caller's contract.
    unsafe { (*map).input(len).as_mut_ptr() }
}

/// One sample (`discovery::DiscoveryMap::sample`); returns a pointer to its `u32` output, valid
/// until the next call. `index` and `gates` are the map's sight handles, or null for a sample
/// without line of sight.
///
/// # Safety
/// `map` is live, its input holds a whole sample, and `index` and `gates` are live or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn discovery_sample(
    map: *mut discovery::DiscoveryMap,
    index: *mut sight::SightIndex,
    gates: *mut sight::GateSet,
) -> *const u32 {
    // SAFETY: the caller's contract.
    unsafe {
        let sight = if index.is_null() || gates.is_null() {
            None
        } else {
            Some((&mut *index, &mut *gates))
        };
        (*map).sample(sight).as_ptr()
    }
}

// The new tick's live adapter (27.3 "Live adapter (3d.1)"). A match is built once from a setup
// buffer and the map's existing handles, then driven by whole ticks. Every word layout is
// `tick/codec.rs`'s. Output buffers belong to the match and are valid until its next call.

use tick::codec::CodecError;

thread_local! {
    static LAST_SETUP_ERROR: std::cell::Cell<Option<CodecError>> = const { std::cell::Cell::new(None) };
}

/// Builds a match from `setup_len` words at `setup` (a `core_alloc` buffer JavaScript filled and
/// frees itself), copying the map's handles: the core never aliases JavaScript's gate mask or
/// polygon buffers. The sight pair and the discovery triple are each null when absent.
/// Returns null for a malformed setup, or for a sight or discovery group with only some of its
/// handles, and records the failure reason and word offset for `match_setup_error_at` /
/// `match_setup_error_reason`.
///
/// # Safety
/// `setup` holds `setup_len` `f64`s, and each handle is null or live.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn match_new(
    setup: *const f64,
    setup_len: usize,
    sight_index: *const sight::SightIndex,
    gate_set: *const sight::GateSet,
    discovery_map: *const discovery::DiscoveryMap,
    discovery_index: *const sight::SightIndex,
    discovery_gates: *const sight::GateSet,
    roofs: *const discovery::DiscoveryMap,
) -> *mut tick::codec::LiveMatch {
    LAST_SETUP_ERROR.set(None);
    // SAFETY: the caller's contract; a null handle is `None`.
    let (sight_index, gate_set, discovery_map, discovery_index, discovery_gates) = unsafe {
        (
            sight_index.as_ref(),
            gate_set.as_ref(),
            discovery_map.as_ref(),
            discovery_index.as_ref(),
            discovery_gates.as_ref(),
        )
    };
    let sight = match (sight_index, gate_set) {
        (Some(index), Some(gates)) => Some((index, gates)),
        (None, None) => None,
        _ => {
            LAST_SETUP_ERROR.set(Some(CodecError {
                at: 0,
                what: "mismatched sight handles",
                opening_actor: None,
            }));
            return std::ptr::null_mut();
        }
    };
    let discovery = match (discovery_map, discovery_index, discovery_gates) {
        (Some(map), Some(index), Some(gates)) => Some((map, index, gates)),
        (None, _, _) => None,
        _ => {
            LAST_SETUP_ERROR.set(Some(CodecError {
                at: 0,
                what: "mismatched discovery handles",
                opening_actor: None,
            }));
            return std::ptr::null_mut();
        }
    };
    let handles = tick::codec::Handles {
        sight,
        discovery,
        roofs: unsafe { roofs.as_ref() },
    };
    // SAFETY: the caller's contract.
    match tick::codec::LiveMatch::new(unsafe { items(setup, setup_len) }, handles) {
        Ok(game) => Box::into_raw(Box::new(game)),
        Err(err) => {
            LAST_SETUP_ERROR.set(Some(err));
            std::ptr::null_mut()
        }
    }
}

/// Word offset of the last `match_new` failure (0 when none or before decoding).
#[unsafe(no_mangle)]
pub extern "C" fn match_setup_error_at() -> usize {
    LAST_SETUP_ERROR.get().map_or(0, |err| err.at)
}

/// Copies up to `cap` UTF-8 bytes of the last `match_new` failure reason into `out` and returns
/// the byte count written.
///
/// # Safety
/// `out` points to `cap` writable bytes, or `cap` is zero.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_setup_error_reason(out: *mut u8, cap: usize) -> usize {
    let Some(err) = LAST_SETUP_ERROR.get() else {
        return 0;
    };
    if cap == 0 || out.is_null() {
        return 0;
    }
    let detail;
    let reason = if let Some(actor) = err.opening_actor {
        let kind = match actor.kind {
            tick::ActorKind::Contestant => "contestant",
            tick::ActorKind::Gladiator => "gladiator",
        };
        detail = format!("{} for {kind} seat {}", err.what, actor.seat);
        detail.as_str()
    } else {
        err.what
    };
    let mut len = reason.len().min(cap);
    while len > 0 && !reason.is_char_boundary(len) {
        len -= 1;
    }
    // SAFETY: the caller guarantees `out` has `cap >= len` writable bytes.
    unsafe {
        std::ptr::copy_nonoverlapping(reason.as_ptr(), out, len);
    }
    len
}

/// # Safety
/// `game` came from `match_new` and is freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_free(game: *mut tick::codec::LiveMatch) {
    // SAFETY: the caller's contract.
    drop(unsafe { Box::from_raw(game) });
}

/// Attaches both validated clearances to a match during setup. The match shares the buffers
/// with the room's handle so JavaScript can keep borrowing them for the current planner.
///
/// # Safety
/// `game` is live and exclusive. `navigation` is a live handle from `runtime_navigation_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_set_navigation(
    game: *mut tick::codec::LiveMatch,
    navigation: *const std::rc::Rc<runtime_navigation::RuntimeNavigation>,
) -> u32 {
    if game.is_null() || navigation.is_null() {
        return 0;
    }
    // SAFETY: the caller keeps both handles live for the call.
    unsafe { u32::from((*game).set_navigation(&*navigation)) }
}

/// The inbound buffer, resized to `words` `f64`s: `match_submit`'s rows. Setup needs no such
/// buffer, since `match_new` reads a `core_alloc` buffer the caller owns.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_input(game: *mut tick::codec::LiveMatch, words: usize) -> *mut f64 {
    // SAFETY: the caller's contract.
    unsafe { (*game).input(words).as_mut_ptr() }
}

/// Submits the first `count` inbound rows of the input buffer for `tick` and returns how many
/// the match queued. One flag byte per row is at `match_submit_flags`.
///
/// # Safety
/// `game` is live and its input buffer holds `count` rows.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_submit(
    game: *mut tick::codec::LiveMatch,
    tick: u32,
    count: usize,
) -> u32 {
    // SAFETY: the caller's contract.
    unsafe { (*game).submit(tick, count) }
}

/// The last submit's flags, one byte per row: 1 when queued. Its length is that call's `count`.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_submit_flags(game: *const tick::codec::LiveMatch) -> *const u8 {
    // SAFETY: the caller's contract.
    unsafe { (*game).flags().as_ptr() }
}

/// Steps one tick and returns its encoded `CompletedTick`, or null once the match is over. The
/// words are `match_output_len` long.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_step(game: *mut tick::codec::LiveMatch) -> *const f64 {
    // SAFETY: the caller's contract.
    unsafe {
        if (*game).step() {
            (*game).output().as_ptr()
        } else {
            std::ptr::null()
        }
    }
}

/// Arrange a permanent spring in the Physics Lab's match. The six input words are the two prop
/// IDs, rest length, stiffness, damping and force limit. Returns 1 when accepted.
/// Lab reruns arrange these springs during setup. Match snapshots omit them.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_lab_spring(game: *mut tick::codec::LiveMatch) -> u32 {
    // SAFETY: the caller's contract.
    unsafe { u32::from((*game).lab_spring()) }
}

/// Queue an actor impulse for the Physics Lab's next solve. Returns 1 when accepted.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_lab_impulse(
    game: *mut tick::codec::LiveMatch,
    actor: f64,
    x: f64,
    y: f64,
) -> u32 {
    // SAFETY: the caller's contract.
    unsafe { u32::from((*game).lab_impulse(actor, x, y)) }
}

/// The match solver's final-substep diagnostic samples, for the Physics Lab. The words are
/// `match_output_len` long.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_lab_diagnostics(game: *mut tick::codec::LiveMatch) -> *const f64 {
    // SAFETY: the caller's contract.
    unsafe {
        (*game).lab_diagnostics();
        (*game).output().as_ptr()
    }
}

/// The word count of the last tick, snapshot, memory, cue, bot-route or lab output.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_output_len(game: *const tick::codec::LiveMatch) -> usize {
    // SAFETY: the caller's contract.
    unsafe { (*game).output().len() }
}

/// The encoded `Snapshot` of the last completed tick.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_snapshot(game: *mut tick::codec::LiveMatch) -> *const f64 {
    // SAFETY: the caller's contract.
    unsafe {
        (*game).snapshot();
        (*game).output().as_ptr()
    }
}

/// The contestant's encoded discovery memory: the word 0 for none.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_memory(
    game: *mut tick::codec::LiveMatch,
    actor_word: f64,
) -> *const f64 {
    // SAFETY: the caller's contract.
    unsafe {
        (*game).memory(actor_word);
        (*game).output().as_ptr()
    }
}

/// The bot's remaining route, as pairs of coordinates.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_bot_route(
    game: *mut tick::codec::LiveMatch,
    actor_word: f64,
) -> *const f64 {
    unsafe {
        (*game).bot_route(actor_word);
        (*game).output().as_ptr()
    }
}

/// The remaining routes of bots that have made a plan, including empty routes.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_bot_routes(game: *mut tick::codec::LiveMatch) -> *const f64 {
    // SAFETY: the caller's contract.
    unsafe {
        (*game).bot_routes();
        (*game).output().as_ptr()
    }
}

/// Per-tick bot decision traces (goal, target, leg, steering, and remaining route).
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_bot_traces(game: *mut tick::codec::LiveMatch) -> *const f64 {
    // SAFETY: the caller's contract.
    unsafe {
        (*game).bot_traces();
        (*game).output().as_ptr()
    }
}

/// The listener's encoded cues (a count word, then rows): the word 0 for none.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_heard(
    game: *mut tick::codec::LiveMatch,
    actor_word: f64,
) -> *const f64 {
    // SAFETY: the caller's contract.
    unsafe {
        (*game).heard(actor_word);
        (*game).output().as_ptr()
    }
}

/// An effect a scenario arranged before the start, in the frame's order: 1 when taken, 0 when
/// refused. The caller makes these once after `match_new`, before the first step.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_arrange_effect(
    game: *mut tick::codec::LiveMatch,
    kind: f64,
    x: f64,
    y: f64,
    radius: f64,
    expires_at: f64,
) -> u32 {
    // SAFETY: the caller's contract.
    unsafe { u32::from((*game).arrange_effect(kind, [x, y], radius, expires_at)) }
}

/// Where an actor stands when it has no body at the start, taken only when none is known. The
/// caller makes it once after `match_new`.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_stand(
    game: *mut tick::codec::LiveMatch,
    actor_word: f64,
    x: f64,
    y: f64,
) {
    // SAFETY: the caller's contract.
    unsafe { (*game).stand(actor_word, [x, y]) }
}

/// The last command sequence spent for the actor, or -1.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_acknowledged(
    game: *const tick::codec::LiveMatch,
    actor_word: f64,
) -> f64 {
    // SAFETY: the caller's contract.
    unsafe { (*game).acknowledged(actor_word) }
}

/// Builds a bounded prediction island from the same body rows as match setup. The core copies them.
///
/// # Safety
/// `words` points to `len` initialized f64 values.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn prediction_new(
    words: *const f64,
    len: usize,
) -> *mut tick::PredictionIsland {
    let words = unsafe { items(words, len) };
    layout::decode::<Vec<tick::BodySpec>>(words)
        .ok()
        .and_then(|specs| tick::PredictionIsland::new(specs, None))
        .map_or(std::ptr::null_mut(), |island| {
            Box::into_raw(Box::new(island))
        })
}

/// # Safety
/// `island` came from `prediction_new` and has not been freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn prediction_free(island: *mut tick::PredictionIsland) {
    drop(unsafe { Box::from_raw(island) });
}

/// Returns the seven pose words, then the contact count and optional four-word contact rows.
///
/// # Safety
/// `island` came from `prediction_new` and has not been freed. The output remains valid until
/// the next step or until the island is freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn prediction_step(
    island: *mut tick::PredictionIsland,
    x: f64,
    y: f64,
    acceleration: f64,
    observe: u32,
) -> *const f64 {
    unsafe { &mut *island }
        .step(
            tick::Motor {
                velocity: [x, y],
                acceleration,
            },
            observe != 0,
        )
        .as_ptr()
}

/// A player's prediction and the words of its last answer.
pub struct Predictor {
    prediction: tick::Prediction,
    output: Vec<f64>,
}

impl Predictor {
    fn answer(&mut self, predicted: Option<tick::Predicted>) -> *const f64 {
        let Some(predicted) = predicted else {
            return std::ptr::null();
        };
        self.output.clear();
        layout::Layout::put(&predicted, &mut self.output);
        self.output.as_ptr()
    }
}

/// Starts predicting on a map (`PredictionMap`), or null for words that do not decode.
///
/// # Safety
/// `words` points to `len` initialized f64 values.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn predictor_new(words: *const f64, len: usize) -> *mut Predictor {
    let words = unsafe { items(words, len) };
    layout::decode(words).map_or(std::ptr::null_mut(), |map| {
        Box::into_raw(Box::new(Predictor {
            prediction: tick::Prediction::new(map),
            output: Vec::new(),
        }))
    })
}

/// # Safety
/// `predictor` came from `predictor_new` and has not been freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn predictor_free(predictor: *mut Predictor) {
    drop(unsafe { Box::from_raw(predictor) });
}

/// Takes a `PredictionFrame` and returns a `Predicted`, valid until the next call, or null for words that do not decode.
///
/// # Safety
/// `predictor` is live, and `words` points to `len` initialized f64 values.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn predictor_correct(
    predictor: *mut Predictor,
    words: *const f64,
    len: usize,
) -> *const f64 {
    let (predictor, words) = unsafe { (&mut *predictor, items(words, len)) };
    let predicted = layout::decode(words).ok();
    let predicted = predicted.and_then(|frame| predictor.prediction.correct(frame));
    predictor.answer(predicted)
}

/// Takes a `PredictionInput` and returns a `Predicted`, valid until the next call, or null before any frame.
///
/// # Safety
/// `predictor` is live, and `words` points to `len` initialized f64 values.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn predictor_input(
    predictor: *mut Predictor,
    words: *const f64,
    len: usize,
) -> *const f64 {
    let (predictor, words) = unsafe { (&mut *predictor, items(words, len)) };
    let predicted = layout::decode(words).ok();
    let predicted = predicted.and_then(|input| predictor.prediction.input(input));
    predictor.answer(predicted)
}

#[cfg(test)]
mod tests {
    use std::ptr::{null, null_mut};

    #[test]
    fn match_new_records_bounded_setup_error() {
        let bad = [1.0, 2.0, -1.0];
        let game = unsafe {
            super::match_new(
                bad.as_ptr(),
                bad.len(),
                null(),
                null(),
                null(),
                null(),
                null(),
                null(),
            )
        };
        assert_eq!(game, null_mut());
        assert_eq!(super::match_setup_error_at(), 2);
        let mut buf = [0u8; 64];
        let len = unsafe { super::match_setup_error_reason(buf.as_mut_ptr(), buf.len()) };
        assert_eq!(std::str::from_utf8(&buf[..len]).unwrap(), "not an integer");

        let mut tiny = [0u8; 3];
        let bounded = unsafe { super::match_setup_error_reason(tiny.as_mut_ptr(), tiny.len()) };
        assert_eq!(bounded, 3);
        assert_eq!(&tiny, b"not");
    }
}
