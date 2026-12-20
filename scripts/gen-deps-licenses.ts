// 生成 deps-licenses.yaml：记录当前版本实际用到的全部依赖及许可证，随版本一起提交/发布。
// 来源：deno.lock（npm / jsr 精确版本）+ node_modules 的 package.json（license）+ Cargo.lock（Rust crates）。
// Windows 下 URL.pathname 形如 /C:/...，需去掉前导斜杠才能作为文件路径
const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1").replace(/\/$/, "");
const join = (...parts: string[]) => parts.join("/");
const version = JSON.parse(await Deno.readTextFile(join(root, "deno.json"))).version as string;
const lock = JSON.parse(await Deno.readTextFile(join(root, "deno.lock"))) as {
  specifiers: Record<string, string>;
  npm: Record<string, { integrity?: string; dependencies?: Record<string, string> }>;
  jsr: Record<string, { integrity?: string }>;
};

// npm license 从 node_modules/.deno/<pkg@ver>/node_modules/<name>/package.json 读取
const licenseOf = new Map<string, string>();
try {
  const denoDir = join(root, "node_modules", ".deno");
  for await (const e of Deno.readDir(denoDir)) {
    if (!e.isDirectory) continue;
    const inner = join(denoDir, e.name, "node_modules");
    try {
      const readPkg = async (dir: string) => {
        try {
          const pj = JSON.parse(await Deno.readTextFile(join(dir, "package.json"))) as {
            name?: string; version?: string; license?: string | { type: string }[];
          };
          if (!pj.name) return;
          const lic = typeof pj.license === "string"
            ? pj.license
            : Array.isArray(pj.license)
              ? pj.license.map((l) => l.type).join(" OR ")
              : "UNKNOWN";
          licenseOf.set(`${pj.name}@${pj.version}`, lic || "UNKNOWN");
        } catch { /* ignore */ }
      };
      for await (const p of Deno.readDir(inner)) {
        if (!p.isDirectory) continue;
        if (p.name.startsWith("@")) {
          // scoped package: inner/@scope/name
          try {
            for await (const sp of Deno.readDir(join(inner, p.name))) {
              if (sp.isDirectory) await readPkg(join(inner, p.name, sp.name));
            }
          } catch { /* ignore */ }
        } else {
          await readPkg(join(inner, p.name));
        }
      }
    } catch { /* ignore */ }
  }
} catch { /* node_modules 不存在时只输出版本信息 */ }

const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const lines: string[] = [
  `# 由 scripts/gen-deps-licenses.ts 自动生成，请勿手改`,
  `version: ${q(version)}`,
  `generated_at: ${q(new Date().toISOString())}`,
  `npm_count: ${Object.keys(lock.npm).length}`,
  `jsr_count: ${Object.keys(lock.jsr).length}`,
  `specifier_count: ${Object.keys(lock.specifiers).length}`,
  "",
  "npm:",
];
for (const spec of Object.keys(lock.npm).sort()) {
  // deno.lock npm key 形如 "name@version"
  const at = spec.lastIndexOf("@");
  const name = spec.slice(0, at);
  const ver = spec.slice(at + 1);
  lines.push(`  - name: ${q(name)}`);
  lines.push(`    version: ${q(ver)}`);
  lines.push(`    license: ${q(licenseOf.get(spec) ?? licenseOf.get(`${name}@${ver}`) ?? "UNKNOWN")}`);
}
lines.push("", "jsr:", "");
for (const spec of Object.keys(lock.jsr).sort()) {
  lines.push(`  - specifier: ${q(spec)}`);
  lines.push(`    resolved: ${q(lock.jsr[spec].integrity?.slice(0, 24) ?? "")}`);
}
lines.push("", "cargo:", "");
try {
  const cargo = await Deno.readTextFile(join(root, "src-tauri", "Cargo.lock"));
  let current: { name?: string; version?: string } = {};
  for (const line of cargo.split("\n")) {
    if (line === "[[package]]") {
      if (current.name) lines.push(`  - name: ${q(current.name)}\n    version: ${q(current.version ?? "")}`);
      current = {};
    } else if (line.startsWith("name = ")) current.name = line.slice(7).replace(/"/g, "");
    else if (line.startsWith("version = ")) current.version = line.slice(10).replace(/"/g, "");
  }
  if (current.name) lines.push(`  - name: ${q(current.name)}\n    version: ${q(current.version ?? "")}`);
} catch { /* no Cargo.lock */ }

const out = join(root, "deps-licenses.yaml");
await Deno.writeTextFile(out, lines.join("\n") + "\n");
console.log(`>> ${out} (${Object.keys(lock.npm).length} npm, ${Object.keys(lock.jsr).length} jsr)`);
