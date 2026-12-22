//! The room host's crate (docs/27.5): what turns a match's ticks into what its viewers are sent.
//!
//! So far it holds the wire schema ([`schema`]), which `tools/build-core.mjs` reads from the built module and writes out
//! for TypeScript. No host loads the module yet, and it does not depend on the core. Stage 3 brings both.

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
