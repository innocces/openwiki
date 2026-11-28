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
}

function defaultDataDir(): string {
  const env = Deno.env.get("OPENWIKI_DATA_DIR");
  if (env) return env;
  const home = Deno.env.get("HOME") ?? "/tmp";
  return join(home, ".local", "share", "openwiki");
}

export async function loadConfig(): Promise<Config> {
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
  };
}
