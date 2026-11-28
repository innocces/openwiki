// 环境判定：桌面（tauri 协议）vs dev/浏览器。
export function isDesktop(): boolean {
  const proto = location.protocol;
  return proto.startsWith("tauri") || proto === "asset:" || proto === "http://tauri.localhost";
}
