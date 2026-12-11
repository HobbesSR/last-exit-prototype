//! What a sleeping body costs the step, and what keeping it out would save (#1469, 42.85).
//!
//! A timing probe, not a test: `cargo test --release -p last-exit-core body_cost -- --ignored --nocapture`, from
//! `rust/`. Four worlds hold the same 11 moving actors and static map. Three also hold the same crates at rest:
//! - `full` gives every crate a row, as the tick did before #1469, so the step's per-substep passes (motors, speed
//!   caps, positions) visit it;
//! - `skip` leaves them asleep in Rapier and out of the rows, as the tick does now: the step visits only the awake;
//! - `disabled` turns their bodies off (`RigidBody::set_enabled(false)`), out of the rows;
//! - `removed` has no crates.
//!
//! The worlds are measured in alternating rounds. The probe is native, so its absolute times are not the WASM
//! core's; it splits the cost between the wrapper and Rapier.
#![allow(clippy::disallowed_types, clippy::disallowed_methods)]

use std::time::Instant;

use super::*;

const STATIC: u32 = 0x0001_000f;
const ACTOR: u32 = 0x0002_0007;
const PROP: u32 = 0x0004_0007;

fn body(
    world: &mut World,
    kind: u32,
    groups: u32,
    shape: u32,
    [a, b]: [f64; 2],
    [x, y]: [f64; 2],
) -> u32 {
    let damping = if kind == KIND_PROP {
        [Some(2.0), Some(2.0)]
    } else {
        [None; 2]
    };
    let params = BodyParams {
        kind,
        map_geometry: kind == KIND_STATIC,
        pose: [x, y, 0.0, 0.0, 0.0, 0.0],
        material: [2.0, 0.4, 0.0],
        damping,
        groups,
    };
    let slot = world
        .add_body((), &params, shape, a, b, &[], false)
        .expect("a body");
    if kind != KIND_STATIC {
        world.set_limits(slot, 768.0, 0.0);
    }
    slot
}

/// A world of `statics` boxes on a 100-unit grid, 11 actors in one corner and `crates` crates at rest between the
/// boxes. Returns the world, the actor slots and the crate slots.
fn world(statics: usize, crates: usize) -> (World, Vec<u32>, Vec<u32>) {
    let mut world = World::new();
    let side = (statics as f64).sqrt().ceil() as usize;
    for i in 0..statics {
        let at = [(i % side) as f64 * 100.0, (i / side) as f64 * 100.0];
        body(&mut world, KIND_STATIC, STATIC, SHAPE_BOX, [10.0, 10.0], at);
    }
    let actors = (0..11)
        .map(|i| {
            body(
                &mut world,
                KIND_ACTOR,
                ACTOR,
                SHAPE_CIRCLE,
                [12.0, 0.0],
                [50.0 + i as f64 * 100.0, 50.0],
            )
        })
        .collect();
    let crates = (0..crates)
        .map(|i| {
            let at = [
                50.0 + (i % side) as f64 * 100.0,
                250.0 + (i / side) as f64 * 100.0,
            ];
            body(&mut world, KIND_PROP, PROP, SHAPE_BOX, [24.0, 12.0], at)
        })
        .collect();
    (world, actors, crates)
}

/// One tick: the actors walk back and forth under their motors; the crates in `rows` are idle rows.
fn tick(world: &mut World, actors: &[u32], rows: &[u32], tick: usize) {
    let speed = if (tick / 40).is_multiple_of(2) {
        200.0
    } else {
        -200.0
    };
    let count = actors.len() + rows.len();
    let input = world.input(count * DYNAMIC_STRIDE);
    for (i, &slot) in actors.iter().chain(rows).enumerate() {
        let moving = i < actors.len();
        input[i * DYNAMIC_STRIDE..(i + 1) * DYNAMIC_STRIDE].copy_from_slice(&[
            f64::from(slot),
            if moving { 1.0 } else { 0.0 },
            if moving { speed } else { 0.0 },
            0.0,
            if moving { 2000.0 } else { 0.0 },
        ]);
    }
    let out = world.step(count, 0, 0, 0);
    assert_eq!(out[0], 0.0, "the step failed");
}

#[test]
#[ignore = "a timing probe; run it on its own with --release"]
fn body_cost() {
    const CRATES: usize = 512;
    const ROUNDS: usize = 5;
    const TICKS: usize = 200;
    for statics in [3_000, 14_000, 31_000] {
        let mut cases: Vec<(&str, World, Vec<u32>, Vec<u32>)> = Vec::new();
        for name in ["full", "skip", "disabled", "removed"] {
            let (mut w, actors, crates) =
                world(statics, if name == "removed" { 0 } else { CRATES });
            // Settle until every crate sleeps; Rapier's sleep timer runs about two seconds.
            for t in 0..120 {
                tick(&mut w, &actors, &crates, t);
            }
            for &slot in &crates {
                assert!(w.body_mut(slot).is_sleeping(), "a crate is still awake");
            }
            if name == "disabled" {
                for &slot in &crates {
                    w.body_mut(slot).set_enabled(false);
                }
            }
            let rows = if name == "full" { crates } else { Vec::new() };
            cases.push((name, w, actors, rows));
        }
        let mut totals = [0.0f64; 4];
        for round in 0..ROUNDS {
            for (i, (_, w, actors, rows)) in cases.iter_mut().enumerate() {
                let start = Instant::now();
                for t in 0..TICKS {
                    tick(w, actors, rows, 120 + round * TICKS + t);
                }
                totals[i] += start.elapsed().as_secs_f64();
            }
        }
        let per_tick = |i: usize| totals[i] / (ROUNDS * TICKS) as f64 * 1e6;
        let removed = per_tick(3);
        print!("{statics} statics, {CRATES} sleeping crates, us per tick:");
        for (i, (name, ..)) in cases.iter().enumerate() {
            let over = (per_tick(i) - removed) / CRATES as f64;
            print!(
                "  {name} {:.1} ({over:.3} per crate over removed)",
                per_tick(i)
            );
        }
        println!();
    }
}
