//! The room host's crate (docs/27.5): what turns a match's ticks into what its viewers are sent.
//!
//! Its module is the one Node loads: linking the core exports every core function too, so a host that has this module needs
//! no other. The core never depends on this crate, and a browser never loads it, except the Physics Lab's page.
//!
//! [`schema`] is the wire schema, which `tools/build-core.mjs` also writes out for TypeScript.

// Linked for its exports even where nothing here names it.
extern crate last_exit_core;

pub mod schema;
pub mod wire;

use std::sync::LazyLock;

/// The schema's description, as JSON (`wire.rs`).
static DESCRIPTION: LazyLock<String> = LazyLock::new(|| schema::schema().json());

#[unsafe(no_mangle)]
pub extern "C" fn wire_schema() -> *const u8 {
    DESCRIPTION.as_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn wire_schema_length() -> usize {
    DESCRIPTION.len()
}
