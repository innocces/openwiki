// 定期检查全部 workspace 成员的依赖是否为最新版本。
// 用法：
//   deno task deps:check    仅检查；发现过期依赖则以退出码 1 结束（便于 CI/定时任务发现）
//   deno task deps:update   检查并更新到最新版本（deno outdated --update）
const update = Deno.args.includes("--update");

const command = new Deno.Command("deno", {
  args: ["outdated", "--recursive", ...(update ? ["--update"] : [])],
  stdout: "piped",
  stderr: "piped",
});
const output = await command.output();
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");
const stdout = strip(new TextDecoder().decode(output.stdout));
const stderr = strip(new TextDecoder().decode(output.stderr));

if (!output.success) {
  console.error("依赖检查命令执行失败：\n" + (stderr || stdout));
  Deno.exit(2);
}

const rows = (stdout + "\n" + stderr)
  .split("\n")
  .map((l) => l.trim())
  .filter((l) =>
    l.startsWith("│") &&
    !/package/i.test(l) &&
    !/^\|[-\s|]+\|$/.test(l)
  );

if (rows.length) {
  console.log(update ? "已更新以下依赖：" : "发现过期依赖：");
  for (const r of rows) console.log("  " + r);
  if (!update) {
    console.log("\n请运行 `deno task deps:update` 更新，然后重跑构建与测试。");
    Deno.exit(1);
  }
  console.log("\n请用 `deno task web:build` 与 `deno task server:test` 验证更新。");
} else {
  console.log("✓ 所有依赖均为最新版本。");
}
