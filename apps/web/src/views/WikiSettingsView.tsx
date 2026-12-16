// 单个知识库独立设置：模型、Git 基线、Bot、硬规则、本地 Agent 工具。
import { useEffect, useState } from "react";
import { ArrowLeft, Bot, Check, CircleAlert, GitBranch, RefreshCw, Save, Wrench } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { api, type Repo } from "../api.ts";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card.tsx";
import { Input } from "../components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";

interface Settings {
  model: string;
  hardRules: string[];
  botConfig: { enabled?: boolean; provider?: string; model?: string; streaming?: boolean };
  agentTools: { enabled?: boolean; tool?: string; mode?: string; endpoint?: string; command?: string };
  baselineBranch: string;
  git: {
    head: string | null; branch: string | null; state: string | null;
    triggerHash: string | null; triggerMessage: string | null;
    autoSync: number | null; lastGeneratedAt: string | null;
  };
}
interface AgentToolStatus { id: string; name: string; installed: boolean; path?: string; version?: string; protocols: string[] }

export function WikiSettingsView({ repoId, repos, onBack, onChanged }: {
  repoId: number; repos: Repo[]; onBack: () => void; onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [s, setS] = useState<Settings | null>(null);
  const [models, setModels] = useState<{ id: string }[]>([]);
  const [tools, setTools] = useState<AgentToolStatus[]>([]);
  const [probe, setProbe] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const repo = repos.find((r) => r.id === repoId);

  useEffect(() => {
    void Promise.all([
      api<Settings>(`/api/repos/${repoId}/settings`),
      api<{ models: { id: string }[] }>("/api/models/all").catch(() => ({ models: [] })),
      api<{ tools: AgentToolStatus[] }>("/api/agent-tools").catch(() => ({ tools: [] })),
    ]).then(([a, m, tl]) => { setS(a); setModels(m.models); setTools(tl.tools); });
  }, [repoId]);

  if (!s) return <div className="p-10 text-sm text-muted-foreground">{t("common.loading")}</div>;

  const save = async () => {
    setBusy(true);
    try {
      await api(`/api/repos/${repoId}/settings`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: s.model,
          hardRules: s.hardRules,
          botConfig: s.botConfig,
          agentTools: s.agentTools,
          baselineBranch: s.baselineBranch,
        }),
      });
      if (s.git.autoSync !== undefined) {
        await api(`/api/repos/${repoId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ autoSync: Boolean(s.git.autoSync) }),
        });
      }
      toast.success(t("common.saved"));
      onChanged();
    } catch (e) { toast.error((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-10 py-8">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon-sm" onClick={onBack}><ArrowLeft className="size-4" /></Button>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{repo?.name ?? `#${repoId}`} · {t("repoSettings.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("repoSettings.subtitle")}</p>
        </div>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">{t("repoSettings.model")}</CardTitle></CardHeader>
        <CardContent>
          <Select value={s.model || "__default"} onValueChange={(v) => setS({ ...s, model: v === "__default" ? "" : v })}>
            <SelectTrigger className="w-full max-w-lg"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__default">{t("bots.modelDefault")}</SelectItem>
              {models.map((m) => <SelectItem key={m.id} value={m.id}>{m.id}</SelectItem>)}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><GitBranch className="size-4" />{t("repoSettings.git")}</CardTitle>
          <CardDescription>{t("repoSettings.gitHint")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={Boolean(s.git.autoSync)}
              onChange={(e) => setS({ ...s, git: { ...s.git, autoSync: e.target.checked ? 1 : 0 } })} />
            {t("repos.autoSync")}
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-xs text-muted-foreground">{t("repoSettings.baselineBranch")}</p>
              <Input value={s.baselineBranch} placeholder="main" onChange={(e) => setS({ ...s, baselineBranch: e.target.value })} />
            </div>
            <div className="space-y-1 text-xs text-muted-foreground">
              <p>HEAD: <code className="text-foreground">{s.git.head?.slice(0, 8) ?? "—"}</code> · {s.git.branch ?? "—"}</p>
              <p>{t("repoSettings.syncState")}: <Badge variant={s.git.state === "ok" ? "success" : "destructive"}>{s.git.state ?? "ok"}</Badge></p>
              {s.git.triggerHash && <p className="flex items-center gap-1 text-primary"><Check className="size-3" />
                {s.git.triggerHash.slice(0, 8)} {s.git.triggerMessage?.slice(0, 60)}</p>}
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void api(`/api/repos/check-updates`, { method: "POST" }).then(() => toast.success(t("repoSettings.checked")))}>
              <RefreshCw className="size-3.5" />{t("repoSettings.checkNow")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void api(`/api/repos/${repoId}/sync-baseline`, { method: "POST" }).then(() => { toast.success(t("repoSettings.baselineSet")); onChanged(); })}>
              {t("repoSettings.acceptBaseline")}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Bot className="size-4" />{t("repoSettings.bot")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={Boolean(s.botConfig.enabled)}
              onChange={(e) => setS({ ...s, botConfig: { ...s.botConfig, enabled: e.target.checked } })} />
            {t("bots.enabled")}
          </label>
          <div className="grid gap-2 sm:grid-cols-3">
            <Select value={s.botConfig.provider || "feishu"} onValueChange={(v) => setS({ ...s, botConfig: { ...s.botConfig, provider: v } })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="feishu">{t("bots.feishu")}</SelectItem>
                <SelectItem value="dingtalk">{t("bots.dingtalk")}</SelectItem>
              </SelectContent>
            </Select>
            <Select value={s.botConfig.model || "__default"} onValueChange={(v) => setS({ ...s, botConfig: { ...s.botConfig, model: v === "__default" ? undefined : v } })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__default">{t("bots.modelDefault")}</SelectItem>
                {models.map((m) => <SelectItem key={m.id} value={m.id}>{m.id}</SelectItem>)}
              </SelectContent>
            </Select>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(s.botConfig.streaming)}
              onChange={(e) => setS({ ...s, botConfig: { ...s.botConfig, streaming: e.target.checked } })} />{t("bots.streaming")}</label>
          </div>
          <div>
            <p className="mb-1 text-xs text-muted-foreground">{t("bots.hardRules")}</p>
            <textarea className="h-24 w-full rounded-md border bg-transparent p-2 text-xs"
              value={s.hardRules.join("\n")}
              onChange={(e) => setS({ ...s, hardRules: e.target.value.split("\n").filter(Boolean) })} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Wrench className="size-4" />{t("repoSettings.agentTools")}</CardTitle>
          <CardDescription>{t("repoSettings.agentToolsHint")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={Boolean(s.agentTools.enabled)}
              onChange={(e) => setS({ ...s, agentTools: { ...s.agentTools, enabled: e.target.checked } })} />
            {t("bots.enabled")}
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <Select value={s.agentTools.tool || "opencode"} onValueChange={(v) => setS({ ...s, agentTools: { ...s.agentTools, tool: v } })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {tools.map((tl) => <SelectItem key={tl.id} value={tl.id} disabled={!tl.installed}>
                  {tl.name}{tl.installed ? "" : ` (${t("repoSettings.notFound")})`}
                </SelectItem>)}
                <SelectItem value="custom">Custom</SelectItem>
              </SelectContent>
            </Select>
            <Select value={s.agentTools.mode || "cli"} onValueChange={(v) => setS({ ...s, agentTools: { ...s.agentTools, mode: v } })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="cli">CLI</SelectItem>
                <SelectItem value="service">OpenCode service</SelectItem>
                <SelectItem value="daemon">Daemon</SelectItem>
              </SelectContent>
            </Select>
            <Input placeholder="Endpoint" value={s.agentTools.endpoint ?? ""}
              onChange={(e) => setS({ ...s, agentTools: { ...s.agentTools, endpoint: e.target.value } })} />
            <Input placeholder="Command template" value={s.agentTools.command ?? ""}
              onChange={(e) => setS({ ...s, agentTools: { ...s.agentTools, command: e.target.value } })} />
          </div>
          {tools.map((tl) => (
            <p key={tl.id} className="flex items-center gap-2 text-xs text-muted-foreground">
              {tl.installed ? <Check className="size-3 text-primary" /> : <CircleAlert className="size-3" />}
              {tl.name}: {tl.installed ? (tl.version || tl.path) : t("repoSettings.notFound")} · {tl.protocols.join(" / ")}
            </p>
          ))}
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void api(`/api/repos/${repoId}/agent-tools/test`, {
              method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(s.agentTools),
            }).then((r) => setProbe(`HTTP ok: ${(r as { output?: string }).output?.slice(0, 200) ?? ""}`)).catch((e) => setProbe((e as Error).message))}>
              <Wrench className="size-3.5" />{t("repoSettings.testTool")}
            </Button>
            <Button onClick={() => void save()} disabled={busy}><Save className="size-4" />{t("bots.save")}</Button>
          </div>
          {probe && <pre className="max-h-40 overflow-auto rounded-md border bg-muted/40 p-2 text-xs whitespace-pre-wrap">{probe}</pre>}
        </CardContent>
      </Card>
    </div>
  );
}
