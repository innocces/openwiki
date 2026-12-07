// 主题模块：明暗模式 + 强调色，持久化到 localStorage。
// 所有颜色落在 CSS 变量上，Markdown 正文（.wiki-prose）与代码块（.code-block）
// 也引用这些变量，因此会随主题一起变化。
export type ThemeMode = "dark" | "light" | "system";
export type AccentKey = "violet" | "green" | "blue" | "orange" | "rose";

export interface Accent {
  label: string;
  primary: string;
  foreground: string;
}

export const ACCENTS: Record<AccentKey, Accent> = {
  violet: { label: "Ultra Violet", primary: "oklch(0.62 0.14 295)", foreground: "oklch(0.98 0.005 295)" },
  green: { label: "Wiki Green", primary: "oklch(0.68 0.14 155)", foreground: "oklch(0.98 0.01 155)" },
  blue: { label: "Ocean Blue", primary: "oklch(0.62 0.15 250)", foreground: "oklch(0.98 0.005 250)" },
  orange: { label: "Amber", primary: "oklch(0.7 0.15 55)", foreground: "oklch(0.98 0.01 55)" },
  rose: { label: "Rose", primary: "oklch(0.65 0.17 15)", foreground: "oklch(0.98 0.01 15)" },
};

const MODE_KEY = "openwiki-theme-mode";
const ACCENT_KEY = "openwiki-theme-accent";

const listeners = new Set<() => void>();
/** 订阅主题变化（用于让 Markdown / Mermaid 等重绘） */
export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function currentMode(): ThemeMode {
  const v = localStorage.getItem(MODE_KEY);
  return v === "light" || v === "system" ? v : "dark";
}

export function currentAccent(): AccentKey {
  const v = localStorage.getItem(ACCENT_KEY);
  return v && v in ACCENTS ? (v as AccentKey) : "violet";
}

export function setMode(mode: ThemeMode) {
  localStorage.setItem(MODE_KEY, mode);
  applyTheme();
}

export function setAccent(accent: AccentKey) {
  localStorage.setItem(ACCENT_KEY, accent);
  applyTheme();
}

export function applyTheme() {
  const root = document.documentElement;
  const mode = currentMode();
  const dark = mode === "dark"
    || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  root.classList.toggle("light", !dark);
  root.style.colorScheme = dark ? "dark" : "light";

  const accent = ACCENTS[currentAccent()];
  for (const key of ["--primary", "--ring", "--chart-1", "--sidebar-primary", "--sidebar-ring"]) {
    root.style.setProperty(key, accent.primary);
  }
  for (const key of ["--primary-foreground", "--sidebar-primary-foreground"]) {
    root.style.setProperty(key, accent.foreground);
  }
  listeners.forEach((fn) => fn());
}

// 系统主题变化时，若处于「跟随系统」模式则同步刷新
if (typeof window !== "undefined") {
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (currentMode() === "system") applyTheme();
  });
}
