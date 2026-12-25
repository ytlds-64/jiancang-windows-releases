fn main() {
    // The stripped MSVC release ships without debug symbols or a PDB.
    if std::env::var("TARGET").as_deref() == Ok("x86_64-pc-windows-msvc")
        && std::env::var("PROFILE").as_deref() == Ok("release")
    {
        println!("cargo:rustc-link-arg-bin=jiancang-tauri=/DEBUG:NONE");
    }
    tauri_build::build();
}
