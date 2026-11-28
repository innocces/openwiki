fn main() {
    // frontendDist 变化必须触发重编（否则增量构建嵌入旧 UI）
    println!("cargo:rerun-if-changed=../apps/web/dist");
    tauri_build::build()
}
