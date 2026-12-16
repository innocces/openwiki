// 环境检测（简报第 1 条）：检测必要运行环境，缺失时说明原因并提供安装（官方/镜像可选）。
import { useEffect, useState } from "react";
import { CheckCircle2, Download, Globe2, RefreshCw, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { api, type ToolStatus } from "../api.ts";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Checkbox, Label } from "../components/ui/misc.tsx";

interface InstallOutcome { tool: string; ok: boolean; via: "official" | "mirror"; detail: string }

export function SetupView() {
  const { t } = useTranslation();
  const [tools, setTools] = useState<ToolStatus[]>([]);
  const [installed, setInstalled] = useState<InstallOutcome[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [useMirror, setUseMirror] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const d = await api<{ tools: ToolStatus[]; installed: InstallOutcome[] }>("/api/setup/status");
      setTools(d.tools);
      setInstalled(d.installed);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => { void load(); }, []);

  const install = async (tool: string) => {
    setBusy(tool);
    setError(null);
    try {
      const r = await api<InstallOutcome>("/api/setup/install", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tool, useMirror }),
      });
      if (r.ok) {
        setInstalled((x) => [...x, r]);
        toast.success(t("toast.installDone", { tool }), { description: r.via === "mirror" ? t("setup.viaMirror") : t("setup.viaOfficial") });
      } else {
        setError(t("setup.installFailed", { tool, detail: r.detail.slice(-200) }));
      }
      await load();
    } finally {
      setBusy(null);
    }
  };

  const requiredOk = tools.filter((t) => t.required).every((t) => t.ok);

  return (
    <div className="mx-auto max-w-4xl px-10 py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("setup.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("setup.subtitle")}</p>
      </div>

      <div className="mb-5 flex items-center gap-4 rounded-xl border bg-card px-5 py-4">
        <div className="flex-1">
          <div className="flex items-center gap-2 text-sm font-medium">
            {requiredOk
              ? <><CheckCircle2 className="size-4 text-primary" />{t("setup.allReady")}</>
              : <><XCircle className="size-4 text-chart-2" />{t("setup.missing")}</>}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t("setup.mirrorHint")}</p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
          <Checkbox checked={useMirror} onCheckedChange={(v) => setUseMirror(v === true)} />
          <Globe2 className="size-3.5" />{t("setup.useMirror")}
        </label>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          <RefreshCw />{t("setup.recheck")}
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">{t("setup.colComponent")}</th>
              <th className="px-4 py-2.5 font-medium">{t("setup.colStatus")}</th>
              <th className="px-4 py-2.5 font-medium">{t("setup.colVersion")}</th>
              <th className="px-4 py-2.5 font-medium">{t("setup.colWhy")}</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {tools.map((tool) => (
              <tr key={tool.tool} className="border-t border-border/60">
                <td className="whitespace-nowrap px-4 py-3 font-medium">
                  <span className="inline-flex items-center gap-2 align-middle">
                    {tool.name}
                    {tool.required && <Badge variant="destructive" className="shrink-0">{t("setup.required")}</Badge>}
                  </span>
                </td>
                <td className="px-4 py-3">
                  {tool.ok ? <Badge variant="success">{t("setup.installed")}</Badge> : <Badge variant="warning">{t("setup.missingLabel")}</Badge>}
                </td>
                <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                  {tool.version ?? "—"}
                  {tool.path && <div className="text-[11px] opacity-70">{tool.path}</div>}
                </td>
                <td className="max-w-72 px-4 py-3 text-xs text-muted-foreground">{tool.why}</td>
                <td className="px-4 py-3 text-right">
                  {!tool.ok && ["deno", "git", "opencode"].includes(tool.tool) && (
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void install(tool.tool)}>
                      <Download />{busy === tool.tool ? t("setup.installing") : useMirror ? t("setup.installMirror") : t("setup.install")}
                    </Button>
                  )}
                  {!tool.ok && ["claude", "codex", "pi"].includes(tool.tool) && (
                    <Badge variant="outline">{t("setup.optionalTool")}</Badge>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {error && <p className="mt-4 text-sm text-destructive">{error}</p>}

      {installed.length > 0 && (
        <div className="mt-5 rounded-xl border bg-card px-5 py-4">
          <div className="mb-2 text-sm font-medium">{t("setup.installSummary")}</div>
          <div className="space-y-1.5">
            {installed.map((r, i) => (
              <div key={i} className="flex items-center gap-2 text-xs text-muted-foreground">
                <CheckCircle2 className="size-3.5 text-primary" />
                <Badge variant="outline" className="font-mono">{r.tool}</Badge>
                {r.via === "mirror" ? t("setup.viaMirror") : t("setup.viaOfficial")}
              </div>
            ))}
          </div>
          <p className="mt-3 font-mono text-[11px] text-muted-foreground">{t("setup.pathNote")}</p>
        </div>
      )}
    </div>
  );
}
