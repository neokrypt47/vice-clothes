//! The icon, and where Windows looks for DLLs: in its own folder, never beside this program.
fn main() {
    println!("cargo:rustc-link-arg-bins=/DEPENDENTLOADFLAG:0x800");
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build();
}
