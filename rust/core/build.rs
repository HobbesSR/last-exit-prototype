use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo::rerun-if-changed=../../shared/runtime-tuning.ts");
    println!("cargo::rerun-if-changed=build-tuning.mjs");

    let output = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo sets OUT_DIR"));
    let status = Command::new("node")
        .arg("build-tuning.mjs")
        .arg(output.join("blood_tuning.rs"))
        .status()
        .expect("building the core's tuning constants requires Node.js on PATH");
    assert!(
        status.success(),
        "generating the core's tuning constants failed"
    );
}
