// Markdown 渲染：marked → HTML，fenced code 升级为 CodeBlock（shiki 全语言），
// mermaid 代码块渲染为图。React root 管理代码块组件，重渲染时清理。
import { useEffect, useRef } from "react";
import { marked } from "marked";
import { createRoot, type Root } from "react-dom/client";
import { CodeBlock } from "./CodeBlock.tsx";

marked.setOptions({ gfm: true, async: false });

export function Markdown({ text }: { text: string }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const rootsRef = useRef<{ el: Element; root: Root }[]>([]);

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
        mermaid.initialize({ startOnLoad: false, theme: "dark", securityLevel: "strict" });
        for (const node of mermaidNodes) {
          const src = node.getAttribute("data-mermaid") ?? "";
          try {
            const { svg } = await mermaid.render(`mmd-${Math.random().toString(36).slice(2)}`, src);
            node.innerHTML = svg;
            const svgEl = node.querySelector("svg");
            if (svgEl) {
              svgEl.style.maxWidth = "100%";
              svgEl.style.height = "auto";
            }
          } catch {
            node.textContent = "mermaid 图渲染失败";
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

    return () => {
      for (const { root } of rootsRef.current) root.unmount();
      rootsRef.current = [];
    };
  }, [text]);

  return <div ref={bodyRef} className="wiki-prose" />;
}
