// 运行时配置：路径、端口、开关。全部可被环境变量覆盖，便于测试隔离。
import { join } from "@std/path";
import { ensureDir } from "@std/fs";

export interface Config {
  dataDir: string;
  dbPath: string;
  port: number;
  host: string;
  /** 测试/演示模式：LLM 调用返回固定内容，不触达 opencode */
  fakeLlm: boolean;
  /** 免费模型清单巡检间隔（毫秒） */
  modelPollIntervalMs: number;
  /** 额度重置锚点：免费档每日 00:00 UTC（社区交叉验证） */
  quotaResetUtcHour: number;
  /** 持久化后端 */
  dbBackend: "sqlite" | "d1" | "postgres";
  /** Cloudflare D1 */
  d1AccountId?: string;
  d1DatabaseId?: string;
  d1Token?: string;
  /** PostgreSQL 连接串 */
  pgConnectionString?: string;
}

function defaultDataDir(): string {
  const env = Deno.env.get("OPENWIKI_DATA_DIR");
  if (env) return env;
  const home = Deno.env.get("HOME") ?? "/tmp";
  return join(home, ".local", "share", "openwiki");
}

/** macOS 从 Finder 启动桌面应用时 launchd PATH 常为空，补齐 CLI 常见安装目录。 */
export function augmentPath(): string {
  const home = Deno.env.get("HOME") ?? "";
  const candidates = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    home && `${home}/.local/bin`,
    home && `${home}/.opencode/bin`,
    home && `${home}/.deno/bin`,
    home && `${home}/.bun/bin`,
    home && `${home}/.volta/bin`,
  ].filter(Boolean) as string[];
  const existing = candidates.filter((p) => {
    try { return Deno.statSync(p).isDirectory; } catch { return false; }
  });
  const current = (Deno.env.get("PATH") ?? "").split(":").filter(Boolean);
  const path = [...new Set([...existing, ...current])].join(":");
  Deno.env.set("PATH", path);
  return path;
}

export async function loadConfig(): Promise<Config> {
  augmentPath();
  const dataDir = defaultDataDir();
  await ensureDir(dataDir);
  return {
    dataDir,
    dbPath: join(dataDir, "openwiki.db"),
    port: Number(Deno.env.get("OPENWIKI_PORT") ?? 0), // 0 = 随机可用端口
    host: Deno.env.get("OPENWIKI_HOST") ?? "127.0.0.1",
    fakeLlm: Deno.env.get("OPENWIKI_FAKE_LLM") === "1",
    modelPollIntervalMs:
      Number(Deno.env.get("OPENWIKI_MODEL_POLL_MS") ?? 6 * 60 * 60 * 1000),
    quotaResetUtcHour: 0,
    dbBackend: (Deno.env.get("OPENWIKI_DB_BACKEND") as Config["dbBackend"]) || "sqlite",
    d1AccountId: Deno.env.get("OPENWIKI_D1_ACCOUNT_ID"),
    d1DatabaseId: Deno.env.get("OPENWIKI_D1_DATABASE_ID"),
    d1Token: Deno.env.get("OPENWIKI_D1_TOKEN"),
    pgConnectionString: Deno.env.get("OPENWIKI_PG_URL"),
  };
}
