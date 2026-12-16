// 测试点：机器人会话状态机 —— 单问题单处理、确认解析、停止。
import { assert, assertEquals } from "@std/assert";
import { loadConfig } from "../src/config.ts";
import { initDb } from "../src/db.ts";
import {
  createSession, getSession, listSessions, parseChoice, pendingSession, renderAnswer, updateSession,
} from "../src/bots/session.ts";

Deno.test("e2e: bots — 会话创建/确认解析/停止", async () => {
  const config = await loadConfig();
  const dir = await Deno.makeTempDir();
  const orig = Deno.env.get("OPENWIKI_DATA_DIR");
  Deno.env.set("OPENWIKI_DATA_DIR", dir);
  try {
    await initDb({ ...config, dataDir: dir, dbPath: `${dir}/openwiki.db` });
    // initDb 内部 adapter 用的是传入 config 的 dbPath，repo 外键需插入占位仓库
    const { db } = await import("../src/db.ts");
    db().prepare(
      "INSERT INTO repo(id,name,source_type) VALUES(1,'probe','local')",
    ).run();

    const plain = createSession({
      repoId: 1, provider: "dingtalk", botId: "bot-a", externalId: "chat-1", issueRef: "m1",
      question: "这个项目是做什么的？", answer: "一个知识库应用。", options: [],
    });
    assertEquals(plain.state, "answered", "一次性回答后不再等待");
    assertEquals(plain.bot_id, "bot-a", "机器人 ID 应被记录用于模型/配置路由");
    assert(!renderAnswer(plain).includes("可选处理方案"));

    const fix = createSession({
      repoId: 1, provider: "feishu", externalId: "chat-2", issueRef: "m2",
      question: "xx 页面出错了，什么原因？", answer: "**结论**：配置缺失。",
      options: [{ id: 1, title: "补默认值", description: "加默认配置", files: ["apps/server/src/config.ts"] }],
    });
    assertEquals(fix.state, "awaiting_confirm");
    assert(renderAnswer(fix).includes("可选处理方案"));
    assertEquals(pendingSession("chat-2")?.id, fix.id);

    assertEquals(parseChoice("方案1", 1), 1);
    assertEquals(parseChoice("确认", 1), 1);
    assertEquals(parseChoice("create pr", 1), 1);
    assertEquals(parseChoice("随便聊聊", 1), null, "非确认文本不触发改代码");
    assertEquals(parseChoice("方案3", 2), null, "越界方案不触发");

    updateSession(fix.id, { state: "stopped" });
    assertEquals(getSession(fix.id)?.state, "stopped");
    assertEquals(pendingSession("chat-2"), null, "停止后不再继续");
    assert(listSessions(1).length >= 2);
  } finally {
    if (orig === undefined) Deno.env.delete("OPENWIKI_DATA_DIR");
    else Deno.env.set("OPENWIKI_DATA_DIR", orig);
    await Deno.remove(dir, { recursive: true });
  }
});
