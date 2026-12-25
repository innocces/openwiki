// 编辑器风代码块：shiki 全语言高亮 + 语言标签 + 复制 + 行号。
// shiki 按需动态加载（vite 代码分割，桌面包内离线可用）。
import { useEffect, useRef, useState } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { cn } from "../lib/utils.ts";
import { subscribeTheme } from "../theme.ts";
import { useTranslation } from "react-i18next";

type Highlighter = Awaited<ReturnType<typeof import("shiki").createHighlighter>>;

let highlighterPromise: Promise<Highlighter> | null = null;
const highlightedLangs = new Set<string>();

async function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = import("shiki").then((shiki) =>
      shiki.createHighlighter({
        themes: ["github-dark-default", "github-light-default"],
        langs: ["typescript", "javascript", "tsx", "json"],
      }),
    );
  }
  return highlighterPromise;
}

async function highlight(highlighter: Highlighter, code: string, lang: string, theme: string): Promise<string> {
  if (!highlightedLangs.has(lang)) {
    try {
      await highlighter.loadLanguage(lang as never);
      highlightedLangs.add(lang);
    } catch {
      return plainPre(code); // 未知语言：转义后纯文本展示，避免 HTML 注入
    }
  }
  return highlighter.codeToHtml(code, {
    lang,
    theme,
  });
}

export interface CodeBlockProps {
  code: string;
  lang: string;
  filename?: string;
  className?: string;
}

export function CodeBlock({ code, lang, filename, className }: CodeBlockProps) {
  const { t } = useTranslation();
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [numbers, setNumbers] = useState(true);
  const [themeTick, setThemeTick] = useState(0);
  const holder = useRef<HTMLDivElement>(null);

  useEffect(() => subscribeTheme(() => setThemeTick((x) => x + 1)), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const h = await getHighlighter();
        const theme = document.documentElement.classList.contains("light")
          ? "github-light-default"
          : "github-dark-default";
        const out = await highlight(h, code, normalizeLang(lang), theme);
        if (!cancelled) setHtml(out);
      } catch {
        if (!cancelled) setHtml(null);
      }
    })();
    return () => { cancelled = true; };
  }, [code, lang, themeTick]);

  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const lineCount = code.split("\n").length;

  return (
    <div className={cn("code-block group", numbers && "linenumbers", className)}>
      <div className="code-block-header">
        {filename ? (
          <span className="text-foreground/80">{filename}</span>
        ) : null}
        <span className="uppercase tracking-wider">{langLabel(lang)}</span>
        <span className="ml-auto flex items-center gap-1">
          <button
            onClick={() => setNumbers((v) => !v)}
            title={t("wiki.lineNumbers")}
            className={cn(
              "rounded px-1.5 py-0.5 transition-colors cursor-pointer hover:text-foreground",
              numbers ? "text-foreground/80" : "text-muted-foreground/50",
            )}
          >
            #
          </button>
          <button
            onClick={() => void copy()}
            title={t("wiki.copyCode")}
            className="rounded p-1 transition-colors cursor-pointer hover:text-foreground"
          >
            {copied ? <CheckIcon className="size-3.5 text-primary" /> : <CopyIcon className="size-3.5" />}
          </button>
        </span>
      </div>
      {/* eslint-disable-next-line react/no-danger */}
      <div ref={holder} dangerouslySetInnerHTML={{ __html: html ?? plainPre(code) }} />
      <div className="pointer-events-none absolute right-3 bottom-2 font-mono text-[10px] text-muted-foreground/0 transition-colors group-hover:text-muted-foreground/70">
        {t("wiki.lines", { n: lineCount })}
      </div>
    </div>
  );
}

function plainPre(code: string): string {
  const esc = code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<pre><code>${esc}</code></pre>`;
}

function normalizeLang(lang: string): string {
  const map: Record<string, string> = {
    ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", mjs: "javascript", cjs: "javascript",
    py: "python", rb: "ruby", rs: "rust", go: "go", sh: "bash", shell: "bash", zsh: "bash",
    yml: "yaml", md: "markdown", mdx: "mdx", kt: "kotlin", java: "java", c: "c", h: "c",
    cpp: "cpp", "c++": "cpp", cs: "csharp", "c#": "csharp", swift: "swift", dart: "dart",
    php: "php", lua: "lua", r: "r", sql: "sql", html: "html", vue: "vue", svelte: "svelte",
    css: "css", scss: "scss", less: "less", toml: "toml", ini: "ini", diff: "diff",
    dockerfile: "dockerfile", make: "makefile", makefile: "makefile", graphql: "graphql", gql: "graphql",
    zig: "zig", ex: "elixir", exs: "elixir", erl: "erlang", hs: "haskell", scala: "scala",
    pl: "perl", pm: "perl", bat: "bat", ps1: "powershell", powershell: "powershell",
    m: "objc", mm: "objc", f90: "fortran", asm: "asm", wat: "wat", vim: "vimscript",
  };
  return map[lang.toLowerCase()] ?? lang.toLowerCase();
}

function langLabel(lang: string): string {
  const l = lang.trim();
  return l === "typescript" ? "ts" : l || "text";
}
