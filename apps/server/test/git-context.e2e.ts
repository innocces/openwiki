// 测试点：自动增量的分支保护 —— 切回旧提交应识别为祖先，不能触发重建。
import { assert, assertFalse } from "@std/assert";
import { isAncestor, hasCommonAncestor, repoSignature } from "../src/git/context.ts";

Deno.test("e2e: git — 祖先/分叉判定防止旧分支污染", async () => {
  const dir = await Deno.makeTempDir();
  const env = {
    GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@example.com",
  };
  const git = async (...args: string[]) => {
    const o = await new Deno.Command("git", { args: ["-C", dir, ...args], env, stdout: "piped", stderr: "piped" }).output();
    if (!o.success) throw new Error(new TextDecoder().decode(o.stderr));
    return new TextDecoder().decode(o.stdout).trim();
  };
  try {
    await git("init");
    await Deno.writeTextFile(`${dir}/a.txt`, "a");
    await git("add", ".");
    await git("commit", "-m", "first");
    const first = await git("rev-parse", "HEAD");
    await Deno.writeTextFile(`${dir}/b.txt`, "b");
    await git("add", ".");
    await git("commit", "-m", "second");
    const second = await git("rev-parse", "HEAD");

    assert(isAncestor(dir, first, second), "旧提交是新提交的祖先 → 视为回退，应跳过自动增量");
    assertFalse(isAncestor(dir, second, first), "新提交不是旧提交的祖先");
    assert(hasCommonAncestor(dir, first, second));

    const sigNew = repoSignature(dir);
    assert(sigNew.head === second);
    await git("checkout", "--detach", first);
    const sigOld = repoSignature(dir);
    assert(sigOld.head === first);
    assert(sigOld.sig !== sigNew.sig, "指纹随分支/提交变化");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
