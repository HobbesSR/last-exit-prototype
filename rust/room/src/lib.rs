//! The room host's crate (docs/27.5): what turns a match's ticks into what its viewers are sent.
//!
//! Its module is the one Node loads: linking the core exports every core function too, so a host that has this module needs
//! no other. The core never depends on this crate, and a browser never loads it, except the Physics Lab's page.
//!
//! - [`frames`] keeps a match's frames, built from the core's state after each tick, and writes the state a recording stores.
//! - [`schema`] is the wire schema, which `tools/build-core.mjs` also writes out for TypeScript.

pub use last_exit_core::layout;

pub mod bytes;
pub mod delivery;
pub mod exports;
pub mod frames;
pub mod ids;
pub mod json;
pub mod layers;
pub mod records;
pub mod schema;
pub mod views;
pub mod wire;
pub mod yard;
