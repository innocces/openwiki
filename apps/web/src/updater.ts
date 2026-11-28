// 自动更新（仅桌面环境可用）：检查 → 下载（带进度）→ 重启安装。
// 未配置签名公钥/无更新通道时优雅降级（返回可用错误信息给 UI）。
import { isDesktop } from "./env.ts";

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  notes: string | null;
  date: string | null;
}

export interface DownloadProgress {
  downloaded: number;
  total: number | null; // contentLength 可能为 null
}

type ProgressFn = (p: DownloadProgress) => void;

/** 检查更新。返回 UpdateInfo 或 null（已是最新）。 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!isDesktop()) throw new Error("desktop-only");
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) return null;
  return {
    version: update.version,
    currentVersion: update.currentVersion,
    notes: update.body ?? null,
    date: update.date ?? null,
  };
}

/** 下载并安装更新（onProgress 回调进度），完成后调用 relaunch() 重启应用。 */
export async function downloadAndInstall(onProgress: ProgressFn): Promise<void> {
  if (!isDesktop()) throw new Error("desktop-only");
  const { check } = await import("@tauri-apps/plugin-updater");
  const { relaunch } = await import("@tauri-apps/plugin-process");
  const update = await check();
  if (!update) throw new Error("no update available");

  let downloaded = 0;
  let total: number | null = update.totalSize ?? null;
  await update.downloadAndInstall((event) => {
    switch (event.event) {
      case "Started":
        total = event.data.contentLength ?? null;
        onProgress({ downloaded: 0, total });
        break;
      case "Progress":
        downloaded += event.data.chunkLength;
        onProgress({ downloaded, total });
        break;
      case "Finished":
        onProgress({ downloaded: total ?? downloaded, total });
        break;
    }
  });
  // 安装完成后重启应用（macOS 上 relaunch 会以新版本拉起）
  await relaunch();
}
