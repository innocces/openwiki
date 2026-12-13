// OpenWiki 桌面壳：托管 openwiki-server sidecar，端口注入 UI，托盘 + 自动更新。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;
use tauri_plugin_shell::ShellExt;

#[derive(serde::Deserialize)]
struct OwFetchRequest {
    method: String,
    url: String,
    #[serde(default)]
    headers: std::collections::HashMap<String, String>,
    #[serde(default)]
    body: Option<String>,
}

#[derive(serde::Serialize)]
struct OwFetchResponse {
    status: u16,
    body: String,
}

/// 桌面 UI 的后端请求转发：reqwest 走 rust 网络栈，彻底绕开 WKWebView 对本地 http 的限制。
#[tauri::command]
async fn ow_fetch(req: OwFetchRequest) -> Result<OwFetchResponse, String> {
    let client = reqwest::Client::new();
    let method = reqwest::Method::from_bytes(req.method.as_bytes())
        .map_err(|e| e.to_string())?;
    let mut b = client.request(method, &req.url);
    for (k, v) in &req.headers {
        b = b.header(k, v);
    }
    if let Some(body) = req.body {
        b = b.body(body);
    }
    let resp = b.send().await.map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let text = resp.text().await.map_err(|e| e.to_string())?;
    Ok(OwFetchResponse { status, body: text })
}

/// 把后端导出的数据库/文件复制到用户在原生保存对话框中选定的位置。
#[tauri::command]
fn ow_copy_file(from: String, to: String) -> Result<u64, String> {
    std::fs::copy(&from, &to).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            // 启动 sidecar：openwiki-server（deno compile 产物，随包分发）
            // 名称须与 tauri.conf.json externalBin 一致（打包后位于 Contents/MacOS/，扁平无子目录）
            let sidecar = app
                .shell()
                .sidecar("openwiki-server")
                .expect("sidecar 配置错误")
                .env("OPENWIKI_PORT", "41888"); // 固定端口：UI 直接探测，不依赖动态注入
            let (mut rx, _child) = sidecar.spawn().expect("openwiki-server 启动失败");

            // 从 stdout 读取监听地址，注入 webview（UI 通过 window.__OPENWIKI_API__ 访问后端）
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    // plugin-shell v2 的 Stdout 事件为字节流
                    if let tauri_plugin_shell::process::CommandEvent::Stdout(bytes) = event {
                        let line = String::from_utf8_lossy(&bytes);
                        if let Some(port) = parse_port(&line) {
                            let _ = handle
                                .get_webview_window("main")
                                .ok_or_else(|| tauri::Error::WindowNotFound)
                                .and_then(|w| {
                                    w.eval(&format!(
                                        "window.__OPENWIKI_API__ = 'http://127.0.0.1:{port}'"
                                    ))
                                });
                        }
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![ow_fetch, ow_copy_file])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// 从 server 启动日志行提取端口：`[openwiki-server] listening on http://127.0.0.1:<port>`
fn parse_port(line: &str) -> Option<u32> {
    let marker = "listening on http://127.0.0.1:";
    let idx = line.find(marker)?;
    let rest = &line[idx + marker.len()..];
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}
