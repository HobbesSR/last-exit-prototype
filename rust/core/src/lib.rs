//! The simulation core (docs/27), built natively for `cargo test` and to `wasm32-unknown-unknown`
//! as the one module Node and the browser both load (`shared/core.ts`).
//!
//! The WASM module uses plain exports, not wasm-bindgen: the adapter passes flat typed buffers in
//! WASM memory (docs/27, rule 1), so there is no generated JavaScript glue to keep in step.

mod action_types;
mod boundary;
pub mod collision;
pub mod discovery;
mod drop_planner;
mod floor_drag;
mod ground;
mod hooks;
mod item_allocation;
mod math;
mod navigation;
mod physics;
mod placement;
mod players;
mod registry;
mod runtime_map;
pub mod runtime_navigation;
mod scatter;
pub mod sight;
pub mod swept;
pub mod tick;
pub mod world;

use std::alloc::{Layout, alloc, dealloc};
use std::slice;

/// The version of the contract between this module and its JavaScript adapter. A loader checks it
/// before calling anything else, and it changes whenever an export's meaning or layout does.
///
/// 43: the new tick's live adapter (`match_*`, 27.2 3d.1) and its word layout (`tick/codec.rs`).
/// 44: `Fact::Escaped` carries the slots left after it (27.2 3d.2).
/// 45: a pose row carries the body's whole pose (27.2 3d.3).
/// 46: the opening discovery at setup and an unresolved nomination target (27.2 3d.4).
/// 49: runtime map rule tables and flat navigation uploads (27, #1318).
/// 50: committed bot planning and the setup roster (27.2, #1321).
/// 51: private bot routes move from the completed tick to `match_bot_routes` (27.2, #1338).
/// 52: the setup carries arranged knowledge for scenarios (27.2 "Test API", #1358).
/// 55: retire old-world phase 5, 6, 7, hazard and gate-detail exports (#1358).
/// 56: retire the phase-three harness and 13 other store and debug exports, and add
/// `match_lab_spring`, `match_lab_impulse` and `match_lab_diagnostics` (#1391).
/// 57: bounded match setup diagnostics via `match_setup_error_at` and
/// `match_setup_error_reason` (#1416).
/// 60: batched `motor_query_*` exports for prediction and the waiting yard (#1241).
/// 62: the waiting yard's `Arrive` and `Depart` observations and the setup's `endless` flag (#1428 stage 2).
/// 63: batched fog queries (#1222).
/// 64: bounded prediction islands use the tick solver (#1428 stage 3).
pub const ADAPTER_VERSION: u32 = 64;

/// Exported to JavaScript as `adapter_version`.
#[unsafe(no_mangle)]
pub extern "C" fn adapter_version() -> u32 {
    ADAPTER_VERSION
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

/// A map's roof index and the output of its most recent fog query.
pub struct FogQuery {
    roofs: discovery::Roofs,
    output: Vec<f64>,
}

/// Builds a fog query from the discovery roof and fallback building rows.
///
/// # Safety
/// The pointers hold `roof_words` and `building_count * 5` doubles.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fog_query_new(
    roofs: *const f64,
    roof_words: usize,
    buildings: *const f64,
    building_count: usize,
) -> *mut FogQuery {
    // SAFETY: the caller's contract.
    let roofs = unsafe {
        discovery::Roofs::new(
            items(roofs, roof_words),
            items(buildings, building_count * 5),
        )
    };
    Box::into_raw(Box::new(FogQuery {
        roofs,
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

/// Returns eye roof, cast point count, ray tests, then flags per point,
/// followed by any newly cast polygon's flat `x, y, angle, length` rows. Bit 0 marks concealment and
/// bit 1 marks geometric illumination. The result stays valid until the next query or free.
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
    let eye_roof = query.roofs.roof_at(eye_x, eye_y);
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
        let target_roof = query.roofs.roof_at(point[0], point[1]);
        let concealed = target_roof.is_some() && target_roof != eye_roof;
        let lit = discovery::lit_point(polygon, eye_x, eye_y, point[0], point[1]);
        let flags = u32::from(concealed) | (u32::from(lit) << 1);
        query.output.push(f64::from(flags));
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

// Swept contact (`swept::SweptMap`, #1229 stage 5d.1): the static and gate shapes a sweep reads,
// uploaded once. Shape rows are `swept::shapes_from_rows`'s.

/// Builds a sweep map (`swept::SweptMap::new`). The core copies every buffer.
///
/// # Safety
/// The pointers hold `statics_len` words, `static_count` bytes and `gates_len` words.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn swept_map_new(
    statics: *const f64,
    statics_len: usize,
    shots: *const u8,
    static_count: usize,
    gates: *const f64,
    gates_len: usize,
) -> *mut swept::SweptMap {
    // SAFETY: the caller's contract.
    let map = unsafe {
        swept::SweptMap::new(
            swept::shapes_from_rows(items(statics, statics_len)),
            items(shots, static_count).iter().map(|&s| s != 0).collect(),
            swept::shapes_from_rows(items(gates, gates_len)),
        )
    };
    Box::into_raw(Box::new(map))
}

/// # Safety
/// `map` came from `swept_map_new` and is freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn swept_map_free(map: *mut swept::SweptMap) {
    // SAFETY: the caller's contract.
    drop(unsafe { Box::from_raw(map) });
}

/// `geometryContact` (`swept::SweptMap::contact`): the first contact of a sweep, infinity when
/// clear. `pass_see_through` nonzero is the shot policy. `extra_ptr` holds `extra_len` words of shape rows.
///
/// # Safety
/// `map` and `gates` are live, `gates` is the map's gate set with its open mask written, and
/// `extra_ptr` holds `extra_len` words.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn swept_contact(
    map: *const swept::SweptMap,
    gates: *const sight::GateSet,
    pass_see_through: u32,
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
    radius: f64,
    extra_ptr: *const f64,
    extra_len: usize,
) -> f64 {
    // SAFETY: the caller's contract.
    unsafe {
        let extra = swept::shapes_from_rows(items(extra_ptr, extra_len));
        (*map).contact(
            &*gates,
            pass_see_through != 0,
            [ax, ay],
            [bx, by],
            radius,
            &extra,
        )
    }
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
/// The pointers hold 6, `cell_count`, `landmark_count * 3`, `roof_words` and
/// `building_count * 5` items.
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
) -> *mut discovery::DiscoveryMap {
    // SAFETY: the caller's contract.
    let map = unsafe {
        discovery::DiscoveryMap::new(
            items(constants, 6),
            items(inside, cell_count),
            items(landmarks, landmark_count * 3),
            items(roofs, roof_words),
            items(buildings, building_count * 5),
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

// Physics: the world (`world::World`, #1232), its bookkeeping around Rapier's engine
// (`physics::World`, #1192), driven by `shared/physics/world.ts`. A world is a handle; bodies,
// constraints and pushes are named by interned keys. Rows go in through `physics_input`; results
// are left in the world's output buffer, which JavaScript reads through a view made after the call.
// Negative returns are `world::E_*` refusals.

/// Defines an export that takes a live world first and forwards to its method.
macro_rules! world_export {
    ($(#[$doc:meta])* $name:ident($($arg:ident: $ty:ty),*) -> $ret:ty = |$w:ident| $body:expr) => {
        $(#[$doc])*
        ///
        /// # Safety
        /// `world` came from `physics_world_new` and is live.
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn $name(world: *mut world::World, $($arg: $ty),*) -> $ret {
            // SAFETY: the caller's contract.
            let $w = unsafe { &mut *world };
            $body
        }
    };
}

#[unsafe(no_mangle)]
pub extern "C" fn physics_world_new() -> *mut world::World {
    Box::into_raw(Box::new(world::World::new()))
}

/// # Safety
/// `world` came from `physics_world_new` and is freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_world_free(world: *mut world::World) {
    // SAFETY: the caller's contract.
    drop(unsafe { Box::from_raw(world) });
}

world_export!(
    /// The input buffer, resized to `len` `f64`s, for the call that reads rows.
    physics_input(len: usize) -> *mut f64 = |w| w.input(len).as_mut_ptr()
);
world_export!(
    /// The output buffer, as the last call left it.
    physics_output() -> *const f64 = |w| w.output().as_ptr()
);
world_export!(
    /// Interns the ID whose UTF-16 code units fill the input; returns its key.
    physics_intern() -> u32 = |w| w.intern()
);
world_export!(physics_check_queue() -> i32 = |w| w.check_queue());
world_export!(
    /// Queues the body whose row fills the input (`world::World::queue_add_body`).
    physics_queue_add_body() -> i32 = |w| w.queue_add_body()
);
world_export!(physics_queue_remove_body(key: u32) -> i32 = |w| w.queue_remove_body(key));
world_export!(
    /// Queues the constraint whose row fills the input (`world::World::queue_add_constraint`).
    physics_queue_add_constraint() -> i32 = |w| w.queue_add_constraint()
);
world_export!(physics_queue_remove_constraint(key: u32) -> i32 = |w| w.queue_remove_constraint(key));
world_export!(
    /// Queues a force (`impulse` 0) or an impulse.
    physics_queue_push(impulse: u32, key: u32, x: f64, y: f64) -> i32 =
        |w| w.queue_push(impulse != 0, key, x, y)
);
world_export!(physics_can_add_bodies(count: usize) -> u32 = |w| u32::from(w.can_add_bodies(count)));
world_export!(
    /// Applies the queues: 0 or `E_INVALID_CONVEX`. The output holds the facts' count, then the
    /// `kind, key` facts of whatever was done.
    physics_commit() -> i32 = |w| w.commit()
);
world_export!(physics_has_constraint(key: u32) -> u32 = |w| u32::from(w.has_constraint(key)));
world_export!(
    /// The body's generation, or -1.
    physics_generation(key: u32) -> f64 = |w| w.generation(key)
);
world_export!(
    physics_set_motor(key: u32, x: f64, y: f64, accel: f64) -> i32 = |w| w.set_motor(key, x, y, accel)
);
world_export!(
    /// Returns which damping changed: bit 1 linear, bit 2 angular.
    physics_set_damping(key: u32, linear: f64, angular: f64) -> i32 = |w| w.set_damping(key, linear, angular)
);
world_export!(
    physics_set_transform(key: u32, x: f64, y: f64, angle: f64) -> i32 =
        |w| w.set_transform(key, x, y, angle)
);
world_export!(
    /// The body's pose, seven `f64`s in the output; 0 when it has none.
    physics_transform(key: u32) -> u32 = |w| u32::from(w.transform(key))
);
world_export!(physics_overlaps_prop(r: f64, x: f64, y: f64) -> u32 = |w| u32::from(w.overlaps_prop(r, x, y)));
world_export!(
    physics_overlaps_dynamic_box(hx: f64, hy: f64, x: f64, y: f64) -> u32 =
        |w| u32::from(w.overlaps_dynamic_box(hx, hy, x, y))
);
world_export!(
    /// `actors, dynamic, static, constraints` in the output.
    physics_counts() -> u32 = |w| { w.counts(); 4 }
);
world_export!(physics_prepare_statics() -> i32 = |w| w.prepare_statics());
world_export!(
    /// Takes the floors and damping profiles from the input (`floor_drag::Floor::from_input`).
    physics_set_floor() -> u32 = |w| { w.set_floor(); 0 }
);
world_export!(
    /// Floor drag; returns the count of `key, changed, linear, angular` rows in the output.
    physics_floor_drag() -> usize = |w| w.apply_floor_drag()
);
world_export!(
    /// One tick (`world::World::step`); returns a pointer to its output.
    physics_step(discard_contacts: u32) -> *const f64 = |w| w.step(discard_contacts != 0).as_ptr()
);
world_export!(physics_drain_contacts() -> usize = |w| w.drain_contacts());
world_export!(physics_debug_forces() -> usize = |w| w.debug_forces());
world_export!(physics_debug_contacts() -> usize = |w| w.debug_contacts());
world_export!(
    /// `world::SNAPSHOT_STRIDE` rows in ID order; returns their count.
    physics_snapshot(include_static: u32) -> usize = |w| w.snapshot(include_static != 0)
);
world_export!(physics_solid_props() -> usize = |w| w.solid_props());
world_export!(physics_pending() -> u32 = |w| { w.pending(); 0 });
world_export!(physics_constraint_keys() -> usize = |w| w.constraint_keys());

// The tick boundary (`boundary::*`, #1234), driven by `shared/simulation/boundary.ts`: the body sync,
// phase 1's pending admission and the placement search. Each reads the world's boundary input and
// leaves its header and log in the world's boundary output.

world_export!(
    /// The boundary input, resized to `len` `f64`s.
    physics_boundary_input(len: usize) -> *mut f64 = |w| {
        w.boundary_input.resize(len, 0.0);
        w.boundary_input.as_mut_ptr()
    }
);
world_export!(
    /// The boundary output, as the last boundary call left it.
    physics_boundary_output() -> *const f64 = |w| w.boundary_output.as_ptr()
);

/// The whole body sync (`boundary::synchronize`, #1214 stage 6d.6).
///
/// # Safety
/// `world`, `map`, `gates` and `swept` are live, and `gates` is the map's gate set with its open mask written.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_sync(
    world: *mut world::World,
    map: *mut collision::CollisionMap,
    gates: *mut sight::GateSet,
    swept: *const swept::SweptMap,
) {
    // SAFETY: the caller's contract.
    unsafe { boundary::synchronize(&mut *world, &mut *map, &mut *gates, &*swept) }
}

/// The sync's match-pinned settings from the boundary input (`World::configure_sync`, #1214 stage 6d.6).
///
/// # Safety
/// `world` is live and its boundary input holds the settings.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_sync_configure(world: *mut world::World) {
    // SAFETY: the caller's contract.
    unsafe { (*world).configure_sync() }
}

/// Phase 1's pending admission (`boundary::admit_pending`).
///
/// # Safety
/// `world`, `index` and `gates` are live, and `gates` is the map's gate set with its open mask written.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_admit_pending(
    world: *mut world::World,
    index: *const sight::SightIndex,
    gates: *const sight::GateSet,
) {
    // SAFETY: the caller's contract.
    unsafe { boundary::admit_pending(&mut *world, &*index, &*gates) }
}

/// The placement search (`boundary::place`).
///
/// # Safety
/// As `physics_sync`, without the swept map.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_place(
    world: *mut world::World,
    map: *mut collision::CollisionMap,
    gates: *mut sight::GateSet,
) {
    // SAFETY: the caller's contract.
    unsafe { boundary::place(&mut *world, &mut *map, &mut *gates) }
}

/// The drop planner's spiral search (`boundary::scatter`).
///
/// # Safety
/// `world`, `map`, `index` and `gates` are live, and `gates` is the map's gate set with its open mask
/// written.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_scatter(
    world: *mut world::World,
    map: *mut collision::CollisionMap,
    index: *const sight::SightIndex,
    gates: *mut sight::GateSet,
) {
    // SAFETY: the caller's contract.
    unsafe { boundary::scatter(&mut *world, &mut *map, &*index, &mut *gates) }
}

/// The hook's rules after launch (`hooks::run`, #1229): `prepareHooks`, `finishHooks` or
/// `reconcileHooks` by the input's mode, over the world's boundary input and output.
///
/// # Safety
/// `world`, `swept` and `gates` are live, and `gates` is the map's gate set with its open mask written.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_hooks(
    world: *mut world::World,
    swept: *const swept::SweptMap,
    gates: *const sight::GateSet,
) {
    // SAFETY: the caller's contract.
    unsafe { hooks::run(&mut *world, &*swept, &*gates) }
}

/// `solidContact` (`hooks::solid_contact`) with the world's solid props, for the parity check.
///
/// # Safety
/// As `physics_hooks`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_solid_contact(
    world: *mut world::World,
    swept: *const swept::SweptMap,
    gates: *const sight::GateSet,
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
    radius: f64,
) -> f64 {
    // SAFETY: the caller's contract.
    unsafe { hooks::solid_contact(&mut *world, &*swept, &*gates, [ax, ay], [bx, by], radius) }
}

/// The lock mask, one byte per gate (`GateSet::locked`), written as the open mask is.
/// # Safety
/// `gates` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gate_set_locked(gates: *mut sight::GateSet) -> *mut u8 {
    // SAFETY: the caller's contract.
    unsafe { (*gates).locked.as_mut_ptr() }
}
/// The gates' keys and closed bodies' rows, from the boundary input, once per world (`World::load_gates`, #1214 stage
/// 6d.2).
/// # Safety
/// `world` is live and its boundary input holds `count` gate rows.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_gates_load(world: *mut world::World, count: usize) {
    // SAFETY: the caller's contract.
    unsafe { (*world).load_gates(count) }
}
/// Items launched since the last admission (`world::World::launches`, #1214 stage 6d.3): `count` rows of key, vx, vy
/// from the boundary input. A key launched again takes the later motion.
/// # Safety
/// `world` is live and its boundary input holds `count` rows.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_launch(world: *mut world::World, count: usize) {
    // SAFETY: the caller's contract.
    let w = unsafe { &mut *world };
    for k in 0..count {
        let r = &w.boundary_input[k * 3..k * 3 + 3];
        let (key, vx, vy) = (r[0] as world::Key, r[1], r[2]);
        w.launch(key, vx, vy);
    }
}
/// Replace the world's hooks with `count` records from the boundary input (`World::load_hooks`, #1214 stage 6d.4).
/// # Safety
/// `world` is live and its boundary input holds `count` records.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_hooks_load(world: *mut world::World, count: usize) {
    // SAFETY: the caller's contract.
    unsafe { (*world).load_hooks(count) }
}
/// `enqueuePhysicsImpulse` in the core, after JavaScript's validation and sync (`World::enqueue_impulse`, #1214 stage
/// 6d.5); a refusal code, or 0.
/// # Safety
/// `world` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_enqueue_impulse(
    world: *mut world::World,
    key: u32,
    x: f64,
    y: f64,
    limit: f64,
) -> i32 {
    // SAFETY: the caller's contract.
    unsafe { (*world).enqueue_impulse(key, x, y, limit) }
}
/// `enqueuePhysicsAttachment` in the core (`World::enqueue_attachment`); a refusal code, or 0.
/// # Safety
/// `world` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_enqueue_attachment(
    world: *mut world::World,
    key: u32,
    a: u32,
    b: u32,
    max: f64,
) -> i32 {
    // SAFETY: the caller's contract.
    unsafe { (*world).enqueue_attachment(key, a, b, max) }
}
/// The sync's last step: drop pending entries whose bodies changed generation (`World::filter_pending`).
/// # Safety
/// `world` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_filter_pending(world: *mut world::World) {
    // SAFETY: the caller's contract.
    unsafe { (*world).filter_pending() }
}
/// The pending queues, for JavaScript's mirror, written into the boundary output: the impulse and attachment counts,
/// then `key, x, y, generation` per impulse and `key, a, b, max distance, generation a, generation b` per attachment.
/// # Safety
/// `world` is live; the view expires on the next call into the world.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn physics_queues_dump(world: *mut world::World) -> *const f64 {
    // SAFETY: the caller's contract.
    let w = unsafe { &mut *world };
    let mut out = std::mem::take(&mut w.boundary_output);
    out.clear();
    out.extend_from_slice(&[
        w.pending_impulses.len() as f64,
        w.pending_attachments.len() as f64,
    ]);
    for p in &w.pending_impulses {
        out.extend_from_slice(&[f64::from(p.0), p.1, p.2, p.3]);
    }
    for p in &w.pending_attachments {
        out.extend_from_slice(&[
            f64::from(p.key),
            f64::from(p.a),
            f64::from(p.b),
            p.max_distance,
            p.generation_a,
            p.generation_b,
        ]);
    }
    w.boundary_output = out;
    w.boundary_output.as_ptr()
}
/// Node's registrations (`registry::REGISTRATION` words each) from the boundary input into the world's item registry
/// (#1214 stage 6e.1); `replace` starts it afresh. From then on the runs read it.
/// # Safety
/// `world` is live and its boundary input holds `count` registrations.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn item_registry_add(world: *mut world::World, count: usize, replace: u32) {
    // SAFETY: the caller's contract.
    let w = unsafe { &mut *world };
    let rows: Vec<f64> = w.boundary_input[..count * registry::REGISTRATION].to_vec();
    if replace != 0 {
        w.registry = std::rc::Rc::default();
    }
    let registry = std::rc::Rc::make_mut(&mut w.registry);
    for r in rows.chunks(registry::REGISTRATION) {
        registry.insert(r[0], r[1], r[2]);
    }
    w.registry_live = true;
}
/// The ground store's input buffer, resized for `count` records (`ground::Ground`, #1214 stage 6d.1).
/// # Safety
/// `world` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ground_input(world: *mut world::World, count: usize) -> *mut f64 {
    // SAFETY: the caller's contract.
    unsafe { (*world).ground.input(count).as_mut_ptr() }
}
/// The ground store's write: 0 replaces the store with the input, 1 appends the input, 2 removes the record at `at`,
/// 3 puts the input's one record at `at` (`ground::Ground`).
/// # Safety
/// `world` is live and the input holds what the write reads.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ground_write(world: *mut world::World, op: u32, at: usize) {
    // SAFETY: the caller's contract.
    let w = unsafe { &mut *world };
    // The keys awaiting a body follow the ground (#1214 stage 6d.3).
    match op {
        0 => {
            w.ground.load();
            w.rebuild_waiting();
        }
        1 => {
            let words = w.ground.input_words().to_vec();
            w.add_ground(&words);
        }
        2 => w.remove_ground(at),
        3 => w.ground.replace(at),
        _ => panic!("unknown ground write {op}"),
    }
}
/// The player store's upload buffer, resized to `words`: every fixed row, then each equipment (`players::Players`, #1214 stage 6c).
/// # Safety
/// `world` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn players_input(world: *mut world::World, words: usize) -> *mut f64 {
    // SAFETY: the caller's contract.
    unsafe { (*world).players.input(words).as_mut_ptr() }
}
/// Replace the player store with its upload buffer.
/// # Safety
/// `world` is live and its upload buffer holds `count` players.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn players_load(world: *mut world::World, count: usize) {
    // SAFETY: the caller's contract.
    unsafe { (*world).players.load(count) }
}

// The new tick's live adapter (27.2 "Live adapter (3d.1)"). A match is built once from a setup
// buffer and the map's existing handles, then driven by whole ticks. Every word layout is
// `tick/codec.rs`'s. Output buffers belong to the match and are valid until its next call.

#[derive(Clone, Copy, Default)]
struct SetupError {
    at: usize,
    reason: &'static str,
}

thread_local! {
    static LAST_SETUP_ERROR: std::cell::Cell<SetupError> = const {
        std::cell::Cell::new(SetupError { at: 0, reason: "" })
    };
}

/// Builds a match from `setup_len` words at `setup` (a `core_alloc` buffer JavaScript filled and
/// frees itself), copying the map's handles: the core never aliases JavaScript's gate mask or
/// polygon buffers. `swept`, the sight pair and the discovery triple are each null when absent.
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
    swept: *const swept::SweptMap,
    sight_index: *const sight::SightIndex,
    gate_set: *const sight::GateSet,
    discovery_map: *const discovery::DiscoveryMap,
    discovery_index: *const sight::SightIndex,
    discovery_gates: *const sight::GateSet,
    collision: *const collision::CollisionMap,
    roofs: *const discovery::DiscoveryMap,
) -> *mut tick::codec::LiveMatch {
    LAST_SETUP_ERROR.set(SetupError::default());
    // SAFETY: the caller's contract; a null handle is `None`.
    let (swept, sight_index, gate_set, discovery_map, discovery_index, discovery_gates) = unsafe {
        (
            swept.as_ref(),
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
            LAST_SETUP_ERROR.set(SetupError {
                at: 0,
                reason: "mismatched sight handles",
            });
            return std::ptr::null_mut();
        }
    };
    let discovery = match (discovery_map, discovery_index, discovery_gates) {
        (Some(map), Some(index), Some(gates)) => Some((map, index, gates)),
        (None, _, _) => None,
        _ => {
            LAST_SETUP_ERROR.set(SetupError {
                at: 0,
                reason: "mismatched discovery handles",
            });
            return std::ptr::null_mut();
        }
    };
    let handles = tick::codec::Handles {
        swept,
        sight,
        discovery,
        collision: unsafe { collision.as_ref() },
        roofs: unsafe { roofs.as_ref() },
    };
    // SAFETY: the caller's contract.
    match tick::codec::LiveMatch::new(unsafe { items(setup, setup_len) }, handles) {
        Ok(game) => Box::into_raw(Box::new(game)),
        Err(err) => {
            LAST_SETUP_ERROR.set(SetupError {
                at: err.at,
                reason: err.what,
            });
            std::ptr::null_mut()
        }
    }
}

/// Word offset of the last `match_new` failure (0 when none or before decoding).
#[unsafe(no_mangle)]
pub extern "C" fn match_setup_error_at() -> usize {
    LAST_SETUP_ERROR.get().at
}

/// Copies up to `cap` UTF-8 bytes of the last `match_new` failure reason into `out` and returns
/// the byte count written.
///
/// # Safety
/// `out` points to `cap` writable bytes, or `cap` is zero.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_setup_error_reason(out: *mut u8, cap: usize) -> usize {
    let reason = LAST_SETUP_ERROR.get().reason;
    if cap == 0 || out.is_null() || reason.is_empty() {
        return 0;
    }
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

/// What each viewer may receive at the last completed tick and what it has learned: the encoded
/// admission of the viewers in the input buffer (`match_input`), or null when it does not
/// decode. The words are `match_output_len` long.
///
/// # Safety
/// `game` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_admit(game: *mut tick::codec::LiveMatch) -> *const f64 {
    // SAFETY: the caller's contract.
    unsafe {
        if (*game).admit() {
            (*game).output().as_ptr()
        } else {
            std::ptr::null()
        }
    }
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
    tick::codec::prediction_bodies(words)
        .ok()
        .and_then(tick::PredictionIsland::new)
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

/// Allocates a batched motor query (`tick::MotorQuery`) with `surface_count` pre-sorted
/// 7-word surface rows (`x, y, w, h, speed, traction, braking`).
///
/// # Safety
/// `surfaces` points to `surface_count * 7` initialized `f64`s, or `surface_count == 0`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn motor_query_new(
    surfaces: *const f64,
    surface_count: usize,
) -> *mut tick::MotorQuery {
    let words = unsafe { items(surfaces, surface_count * 7) };
    Box::into_raw(Box::new(tick::MotorQuery::new(words)))
}

/// Frees a `MotorQuery` allocated by `motor_query_new`.
///
/// # Safety
/// `query` came from `motor_query_new` and has not been freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn motor_query_free(query: *mut tick::MotorQuery) {
    if !query.is_null() {
        unsafe { drop(Box::from_raw(query)) }
    }
}

/// Resizes the query's input buffer to `words` `f64`s and returns its pointer.
///
/// # Safety
/// `query` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn motor_query_input(query: *mut tick::MotorQuery, words: usize) -> *mut f64 {
    unsafe { (*query).input(words).as_mut_ptr() }
}

/// Evaluates `actor_count` actors in `query`'s input buffer and returns the output pointer
/// (`3 * actor_count` `f64`s: `vx, vy, accel` per actor).
///
/// # Safety
/// `query` is live and its input buffer holds `8 + actor_count * 6` words.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn motor_query_run(
    query: *mut tick::MotorQuery,
    use_surfaces: u32,
    actor_count: usize,
) -> *const f64 {
    unsafe { (*query).run(use_surfaces != 0, actor_count).as_ptr() }
}

#[cfg(test)]
mod tests {
    use std::ptr::{null, null_mut};

    #[test]
    fn exports_the_adapter_version() {
        assert_eq!(super::adapter_version(), super::ADAPTER_VERSION);
    }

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
