// OpenWiki Server 入口：加载配置 → 初始化 DB → 启动调度器 → 起 HTTP 服务。
// 以 deno compile 打成 sidecar 二进制随桌面应用分发；也可 deno task start 独立运行。
import { loadConfig, type Config } from "./src/config.ts";
import { initDb } from "./src/db.ts";
import { handle } from "./src/api.ts";
import { start as schedulerStart, stop as schedulerStop } from "./src/scheduler.ts";
import { startRelay, stopRelay } from "./src/bots/relay.ts";

let config: Config;
try {
  config = await loadConfig();
  await initDb(config);
} catch (e) {
  console.error("[boot] 初始化失败", e);
  Deno.exit(1);
}

schedulerStart();
startRelay();

const server = Deno.serve(
  { port: config.port, hostname: config.host },
  (req) => handle(req),
);

const addr = server.addr as Deno.NetAddr;
console.log(`[openwiki-server] listening on http://${addr.hostname}:${addr.port}`);
console.log(`[openwiki-server] data dir: ${config.dataDir}  fakeLLM=${config.fakeLlm}`);

globalThis.addEventListener("unload", () => {
  schedulerStop();
  stopRelay();
  server.shutdown();
});
