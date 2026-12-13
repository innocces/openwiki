// Markdown 渲染：marked → HTML，fenced code 升级为 CodeBlock（shiki 全语言），
// mermaid 代码块渲染为图。React root 管理代码块组件，重渲染时清理。

/** 给 LLM 生成的 mermaid 做容错：未加引号且含特殊字符的节点标签补上双引号。 */
function sanitizeMermaid(src: string): string {
  return src.split("\n").map((line) =>
    line.replace(/([A-Za-z_][\w-]*)\[([^\[\]]+)\]/g, (whole, id: string, label: string) => {
      const l = label.trim();
      // 已经带引号的保持不动
      if ((l.startsWith('"') && l.endsWith('"')) || (l.startsWith("'") && l.endsWith("'"))) return whole;
      // 仅包含中文/字母数字/空格/+- 的标签是安全的，其它（* @ / . × : 等）加引号
      if (/^[A-Za-z0-9_\u4e00-\u9fa5\s+-]+$/.test(l)) return whole;
      return `${id}["${l.replace(/"/g, "'")}"]`;
    })
  ).join("\n");
}

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileCode, Maximize2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { marked } from "marked";
import { createRoot, type Root } from "react-dom/client";
import { CodeBlock } from "./CodeBlock.tsx";
import { subscribeTheme } from "../theme.ts";
import { api } from "../api.ts";
import { Button } from "./ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog.tsx";

marked.setOptions({ gfm: true, async: false });

type ZoomState =
  | { kind: "svg"; svg: string; src: string }
  | { kind: "img"; url: string; alt: string };

const langFromPath = (p: string) => {
  const ext = p.split(".").pop()?.toLowerCase() ?? "";
  return ({
    ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", rs: "rust",
    md: "markdown", json: "json", py: "python", go: "go", css: "css",
    html: "html", yml: "yaml", yaml: "yaml", sh: "bash", sql: "sql",
  } as Record<string, string>)[ext] ?? ext;
};

export function Markdown({ text, repoId, findText }: { text: string; repoId?: number; findText?: string }) {
  const { t } = useTranslation();
  const bodyRef = useRef<HTMLDivElement>(null);
  const rootsRef = useRef<{ el: Element; root: Root }[]>([]);
  const [zoom, setZoom] = useState<ZoomState | null>(null);
  const [themeTick, setThemeTick] = useState(0);
  const [filePreview, setFilePreview] = useState<{ path: string; content: string | null; error: string | null } | null>(null);
  const [symbol, setSymbol] = useState<{ name: string; snippet: string } | null>(null);
  const [fileMode, setFileMode] = useState<"rendered" | "raw">("rendered");

  useEffect(() => subscribeTheme(() => setThemeTick((x) => x + 1)), []);

  const symbols = useMemo(() => {
    const content = filePreview?.content;
    if (!content) return [] as string[];
    const names = new Set<string>();
    for (const line of content.split("\n")) {
      const m = /\b(?:export\s+)?(?:interface|type|class|enum|function|const)\s+([A-Za-z_$][\w$]*)/.exec(line);
      if (m) names.add(m[1]);
    }
    return [...names].slice(0, 40);
  }, [filePreview?.content]);

  const showSymbol = (name: string) => {
    const content = filePreview?.content ?? "";
    const lines = content.split("\n");
    const idx = lines.findIndex((l) => new RegExp(`\\b(?:interface|type|class|enum|function|const)\\s+${name}\\b`).test(l));
    if (idx < 0) return;
    setSymbol({ name, snippet: lines.slice(Math.max(0, idx - 1), idx + 18).join("\n") });
  };

  const openFile = async (path: string) => {
    setFilePreview({ path, content: null, error: null });
    setSymbol(null);
    setFileMode("rendered");
    if (!repoId) return;
    try {
      const d = await api<{ content: string }>(`/api/repos/${repoId}/file?path=${encodeURIComponent(path)}`);
      setFilePreview({ path, content: d.content, error: null });
    } catch (e) {
      setFilePreview({ path, content: null, error: (e as Error).message });
    }
  };

  const saveBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadSvg = () => {
    if (zoom?.kind === "svg") saveBlob(new Blob([zoom.svg], { type: "image/svg+xml;charset=utf-8" }), "openwiki-diagram.svg");
  };

  const downloadPng = () => {
    if (zoom?.kind !== "svg") return;
    const url = URL.createObjectURL(new Blob([zoom.svg], { type: "image/svg+xml;charset=utf-8" }));
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const scale = 2;
      canvas.width = (img.width || 800) * scale;
      canvas.height = (img.height || 600) * scale;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((blob) => { if (blob) saveBlob(blob, "openwiki-diagram.png"); });
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  };

  useEffect(() => {
    const body = bodyRef.current;
    if (!body || text == null) return;

    for (const { root } of rootsRef.current) root.unmount();
    rootsRef.current = [];
    body.innerHTML = "";

    let html: string;
    try {
      html = marked.parse(text) as string;
    } catch {
      body.textContent = text;
      return;
    }
    body.innerHTML = html;

    // fenced code → CodeBlock 组件
    const blocks = Array.from(body.querySelectorAll("pre > code"));
    for (const codeEl of blocks) {
      const pre = codeEl.parentElement;
      if (!pre) continue;
      const raw = codeEl.textContent ?? "";
      const classLang = /language-([\w+#-]+)/.exec(codeEl.className)?.[1] ?? "";
      const isMermaid = classLang.toLowerCase() === "mermaid";
      const container = document.createElement("div");
      pre.replaceWith(container);
      if (isMermaid) {
        container.dataset.mermaid = raw;
        container.className = "my-4 grid place-items-center rounded-xl border border-border bg-card p-4 overflow-x-auto";
        continue;
      }
      const root = createRoot(container);
      root.render(<CodeBlock code={raw.replace(/\n$/, "")} lang={classLang || "text"} />);
      rootsRef.current.push({ el: container, root });
    }

    // mermaid 异步渲染
    const mermaidNodes = Array.from(body.querySelectorAll("[data-mermaid]"));
    if (mermaidNodes.length) {
      void (async () => {
        const mermaid = (await import("mermaid")).default;
        const light = document.documentElement.classList.contains("light");
        mermaid.initialize({ startOnLoad: false, theme: light ? "light" : "dark", securityLevel: "strict" });
        for (const node of mermaidNodes) {
          const src = node.getAttribute("data-mermaid") ?? "";
          let rendered = false;
          for (const candidate of [src, sanitizeMermaid(src)]) {
            try {
              const { svg } = await mermaid.render(`mmd-${Math.random().toString(36).slice(2)}`, candidate);
              node.innerHTML = svg;
              const svgEl = node.querySelector("svg");
              if (svgEl) {
                svgEl.style.maxWidth = "100%";
                svgEl.style.height = "auto";
              }
              node.classList.add("cursor-pointer");
              node.title = t("wiki.mermaidHint");
              node.onclick = () => setZoom({ kind: "svg", svg, src: candidate });
              rendered = true;
              break;
            } catch { /* 原图失败 → 用容错后的源码再试一次 */ }
          }
          if (!rendered) {
            // 保留原始内容，至少让用户看到图的定义
            const pre = document.createElement("pre");
            pre.className = "w-full overflow-x-auto whitespace-pre-wrap font-mono text-xs";
            pre.textContent = src;
            node.replaceChildren(pre);
          }
        }
      })();
    }

    // 外链新窗口
    for (const a of Array.from(body.querySelectorAll("a"))) {
      if (a instanceof HTMLAnchorElement && /^https?:/.test(a.getAttribute("href") ?? "")) {
        a.target = "_blank";
        a.rel = "noreferrer";
      }
    }

    // 给标题加锚点 id，供页面内目录跳转
    const usedIds = new Set<string>();
    for (const el of Array.from(body.querySelectorAll("h1, h2, h3"))) {
      const text = el.textContent?.trim() ?? "";
      if (!text) continue;
      const base = text.replace(/[^\w\u4e00-\u9fa5]+/g, "-").replace(/^-+|-+$/g, "") || "section";
      let id = base;
      let n = 2;
      while (usedIds.has(id)) id = `${base}-${n++}`;
      usedIds.add(id);
      el.id = id;
    }

    // 页内查找：用 mark 包裹匹配文本（跳过代码块）
    body.querySelectorAll("mark.ow-find").forEach((m) => m.replaceWith(...Array.from(m.childNodes)));
    body.normalize();
    if (findText) {
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => n.parentElement?.closest("pre, code, script, style")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
      });
      const targets: Text[] = [];
      while (walker.nextNode()) targets.push(walker.currentNode as Text);
      const needle = findText.toLowerCase();
      for (const node of targets) {
        const text = node.textContent ?? "";
        const i = text.toLowerCase().indexOf(needle);
        if (i < 0 || !needle) continue;
        try {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + needle.length);
          const mark = document.createElement("mark");
          mark.className = "ow-find rounded-sm bg-yellow-300/40 text-inherit";
          range.surroundContents(mark);
        } catch { /* 跨节点匹配跳过 */ }
      }
    }

    // 正文中的文件路径点击预览源码
    if (repoId) {
      for (const el of Array.from(body.querySelectorAll("code:not(pre code)"))) {
        const path = el.textContent?.trim() ?? "";
        if (!/\.(ts|tsx|js|jsx|rs|md|json|py|go|java|css|html|yml|yaml|toml|sh|sql|txt)\b/i.test(path) && !path.includes("/")) continue;
        el.classList.add("cursor-pointer", "text-primary");
        el.title = t("wiki.openSource");
        el.onclick = () => void openFile(path);
      }
    }

    // 图片点击全屏查看
    for (const el of Array.from(body.querySelectorAll("img"))) {
      if (el instanceof HTMLImageElement) {
        el.classList.add("cursor-zoom-in");
        el.onclick = () => setZoom({ kind: "img", url: el.src, alt: el.alt || "" });
      }
    }

    return () => {
      for (const { root } of rootsRef.current) root.unmount();
      rootsRef.current = [];
    };
  }, [text, themeTick, repoId, findText]);

  return (
    <>
      <div ref={bodyRef} className="wiki-prose" />
      <Dialog open={zoom !== null} onOpenChange={(v) => !v && setZoom(null)}>
        <DialogContent className="fixed left-0 top-0 flex h-screen w-screen max-h-none max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-4 shadow-none sm:max-w-none">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Maximize2 className="size-4" />
              {zoom?.kind === "img" ? t("wiki.imagePreview") : t("wiki.mermaidZoomTitle")}
            </DialogTitle>
            <DialogDescription>
              {zoom?.kind === "img" ? t("wiki.imageZoomDesc") : t("wiki.mermaidZoomDesc")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-lg border bg-card p-4">
            {zoom?.kind === "svg" && (
              <div className="w-full" dangerouslySetInnerHTML={{ __html: zoom.svg }} />
            )}
            {zoom?.kind === "img" && (
              <img src={zoom.url} alt={zoom.alt} className="max-h-full max-w-full object-contain" />
            )}
          </div>
          {zoom?.kind === "svg" && (
            <details className="mt-3 shrink-0">
              <summary className="cursor-pointer text-xs text-muted-foreground">{t("wiki.mermaidSource")}</summary>
              <pre className="mt-2 max-h-32 overflow-auto rounded-md bg-muted p-2 font-mono text-[11px]">{zoom.src}</pre>
            </details>
          )}
          <DialogFooter>
            {zoom?.kind === "svg" && (
              <>
                <Button variant="outline" onClick={downloadSvg}><Download />{t("wiki.downloadSvg")}</Button>
                <Button variant="outline" onClick={downloadPng}><Download />{t("wiki.downloadPng")}</Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={filePreview !== null} onOpenChange={(v) => !v && setFilePreview(null)}>
        <DialogContent className="fixed left-0 top-0 flex h-screen w-screen max-h-none max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-4 shadow-none sm:max-w-none">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileCode className="size-4" />
              <span className="truncate font-mono text-sm">{filePreview?.path}</span>
            </DialogTitle>
            <DialogDescription>{t("wiki.filePreviewDesc")}</DialogDescription>
          </DialogHeader>
          {symbols.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {symbols.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => showSymbol(name)}
                  className="cursor-pointer rounded-full border px-2 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  {name}
                </button>
              ))}
            </div>
          )}
          {symbol && (
            <div className="shrink-0 rounded-lg border bg-card p-2">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-mono font-medium">{t("wiki.symbolDef")}: {symbol.name}</span>
                <button type="button" className="cursor-pointer text-muted-foreground hover:text-foreground" onClick={() => setSymbol(null)}>
                  {t("common.close")}
                </button>
              </div>
              <pre className="max-h-40 overflow-auto rounded bg-muted p-2 font-mono text-[11px]">{symbol.snippet}</pre>
            </div>
          )}
          {filePreview?.content && (
            <div className="flex shrink-0 gap-1.5">
              <Button size="sm" variant={fileMode === "rendered" ? "default" : "outline"} onClick={() => setFileMode("rendered")}>
                {t("wiki.rendered")}
              </Button>
              <Button size="sm" variant={fileMode === "raw" ? "default" : "outline"} onClick={() => setFileMode("raw")}>
                {t("wiki.raw")}
              </Button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-auto">
            {filePreview?.error ? (
              <p className="p-3 text-sm text-destructive">{filePreview.error}</p>
            ) : filePreview?.content ? (
              fileMode === "rendered" && /\.md$/i.test(filePreview.path)
                ? <div className="wiki-prose p-4"><Markdown text={filePreview.content} /></div>
                : <CodeBlock code={filePreview.content} lang={langFromPath(filePreview.path)} />
            ) : (
              <p className="p-3 text-sm text-muted-foreground">{t("wiki.loading")}</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
