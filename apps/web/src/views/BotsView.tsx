// Bot 协作：机器人接入（钉钉/飞书）+ 中转 + Git PR/MR + 会话管理。
import { useEffect, useState } from "react";
import { Bot, Check, CircleStop, Copy, ExternalLink, GitPullRequest, RefreshCw, Save, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { api, type Repo } from "../api.ts";
import { Markdown } from "../components/Markdown.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card.tsx";
import { Input } from "../components/ui/input.tsx";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "../components/ui/select.tsx";

interface BotConfig {
  bindings: { externalId: string; repoId: number; label?: string }[];
  dingtalk: { enabled: boolean; secret?: string; webhook?: string };
  feishu: { enabled: boolean; appId?: string; appSecret?: string; verificationToken?: string; encryptKey?: string };
  style: "concise" | "professional";
  relay: { enabled: boolean; url: string; clientId: string; token: string };
}
interface GitConfig {
  provider: "github" | "gitlab";
  baseUrl?: string;
  token: string;
  baseBranch?: string;
  repos: Record<string, { owner?: string; repo?: string; projectId?: string; path?: string }>;
  detected?: { version: string; apiBase: string; compatible: boolean; note?: string };
}
interface FixOption { id: number; title: string; description: string; files: string[] }
interface Session {
  id: number; repo_id: number; provider: string; external_id: string | null;
  question: string; answer: string | null; state: string; options: FixOption[];
  pr_url: string | null; error: string | null; created_at: string;
}

export function BotsView({ repos }: { repos: Repo[] }) {
  const { t } = useTranslation();
  const [cfg, setCfg] = useState<BotConfig | null>(null);
  const [git, setGit] = useState<GitConfig>({ provider: "github", token: "", repos: {} });
  const [gitJson, setGitJson] = useState("{}");
  const [sessions, setSessions] = useState<Session[]>([]);
  const [urls, setUrls] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [b, g, s] = await Promise.all([
      api<BotConfig>("/api/settings/bots"),
      api<{ config: GitConfig | null }>("/api/settings/git"),
      api<{ sessions: Session[] }>("/api/bot-sessions"),
    ]);
    setCfg(b);
    setGit(g.config ?? { provider: "github", token: "", repos: {} });
    setGitJson(JSON.stringify(g.config?.repos ?? {}, null, 2));
    setSessions(s.sessions);
    if (b.relay.enabled && b.relay.clientId) {
      setUrls({
        dingtalk: `${b.relay.url.replace(/\/$/, "")}/bots/dingtalk/webhook?client=${b.relay.clientId}`,
        feishu: `${b.relay.url.replace(/\/$/, "")}/bots/feishu/webhook?client=${b.relay.clientId}`,
      });
    }
  };
  useEffect(() => { void load(); }, []);

  const saveBots = async () => {
    if (!cfg) return;
    setBusy(true);
    try {
      const next = await api<BotConfig>("/api/settings/bots", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cfg),
      });
      setCfg(next);
      if (next.relay.enabled && next.relay.clientId && next.relay.token) {
        const r = await api<{ ok: boolean; error?: string; webhookUrls?: Record<string, string> }>(
          "/api/settings/bots/relay/register", { method: "POST" },
        );
        if (!r.ok) toast.error(t("bots.relayFail", { msg: r.error ?? "" }));
        else { setUrls(r.webhookUrls ?? null); toast.success(t("bots.relayReady")); }
      }
      toast.success(t("bots.saved"));
      await load();
    } catch (e) {
      toast.error(t("bots.saveFailed", { msg: (e as Error).message }));
    } finally { setBusy(false); }
  };

  const saveGit = async () => {
    setBusy(true);
    try {
      let reposMap: GitConfig["repos"] = {};
      try { reposMap = JSON.parse(gitJson) as GitConfig["repos"]; } catch { throw new Error(t("bots.gitJsonError")); }
      await api("/api/settings/git", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...git, repos: reposMap, detected: undefined }),
      });
      toast.success(t("bots.saved"));
      await load();
    } catch (e) {
      toast.error(t("bots.saveFailed", { msg: (e as Error).message }));
    } finally { setBusy(false); }
  };

  const detect = async () => {
    try {
      const r = await api<{ detected?: GitConfig["detected"]; error?: string }>("/api/settings/git/detect", { method: "POST" });
      if (r.error) toast.error(r.error);
      else toast.success(`${t("bots.detected")}: ${r.detected?.version}`);
      await load();
    } catch (e) { toast.error((e as Error).message); }
  };

  const confirm = async (id: number, option: number) => {
    try {
      const r = await api<{ ok: boolean; message: string; url?: string }>(`/api/bot-sessions/${id}/confirm`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ option }),
      });
      if (r.ok) toast.success(r.message); else toast.error(r.message);
      await load();
    } catch (e) { toast.error((e as Error).message); }
  };

  if (!cfg) return <div className="p-10 text-sm text-muted-foreground">{t("common.loading")}</div>;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-10 py-8">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><Bot className="size-5" />{t("bots.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("bots.subtitle")}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><RefreshCw className="size-4" />{t("bots.relay")}</CardTitle>
          <CardDescription>{t("bots.relayHint")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={cfg.relay.enabled}
              onChange={(e) => setCfg({ ...cfg, relay: { ...cfg.relay, enabled: e.target.checked } })} />
            {t("bots.relayEnable")}
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-xs text-muted-foreground">{t("bots.relayUrl")}</p>
              <Input value={cfg.relay.url} onChange={(e) => setCfg({ ...cfg, relay: { ...cfg.relay, url: e.target.value } })} />
            </div>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">Client ID</p>
              <div className="flex gap-2">
                <Input value={cfg.relay.clientId} onChange={(e) => setCfg({ ...cfg, relay: { ...cfg.relay, clientId: e.target.value } })} />
                <Button variant="outline" size="sm" onClick={() => setCfg({ ...cfg, relay: { ...cfg.relay, clientId: crypto.randomUUID() } })}>
                  {t("bots.generate")}
                </Button>
              </div>
            </div>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">Token</p>
              <div className="flex gap-2">
                <Input value={cfg.relay.token} onChange={(e) => setCfg({ ...cfg, relay: { ...cfg.relay, token: e.target.value } })} />
                <Button variant="outline" size="sm" onClick={() => setCfg({ ...cfg, relay: { ...cfg.relay, token: crypto.randomUUID() } })}>
                  {t("bots.generate")}
                </Button>
              </div>
            </div>
          </div>
          {urls && (
            <div className="space-y-1 rounded-lg border bg-muted/40 p-3 text-xs">
              {Object.entries(urls).map(([k, v]) => (
                <div key={k} className="flex items-center gap-2">
                  <Badge variant="outline">{k}</Badge>
                  <code className="min-w-0 flex-1 truncate">{v}</code>
                  <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard.writeText(v)}><Copy className="size-3" /></Button>
                </div>
              ))}
            </div>
          )}
          <Button onClick={() => void saveBots()} disabled={busy}><Save className="size-4" />{t("bots.save")}</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Settings2 className="size-4" />{t("bots.providers")}</CardTitle>
          <CardDescription>{t("bots.providersHint")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={cfg.dingtalk.enabled}
                onChange={(e) => setCfg({ ...cfg, dingtalk: { ...cfg.dingtalk, enabled: e.target.checked } })} />
              {t("bots.dingtalk")}
            </label>
            <Input placeholder={t("bots.dingtalkSecret")} value={cfg.dingtalk.secret ?? ""}
              onChange={(e) => setCfg({ ...cfg, dingtalk: { ...cfg.dingtalk, secret: e.target.value } })} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={cfg.feishu.enabled}
                onChange={(e) => setCfg({ ...cfg, feishu: { ...cfg.feishu, enabled: e.target.checked } })} />
              {t("bots.feishu")}
            </label>
            <Input placeholder="App ID" value={cfg.feishu.appId ?? ""}
              onChange={(e) => setCfg({ ...cfg, feishu: { ...cfg.feishu, appId: e.target.value } })} />
            <Input placeholder="App Secret" type="password" value={cfg.feishu.appSecret ?? ""}
              onChange={(e) => setCfg({ ...cfg, feishu: { ...cfg.feishu, appSecret: e.target.value } })} />
            <Input placeholder={t("bots.feishuToken")} value={cfg.feishu.verificationToken ?? ""}
              onChange={(e) => setCfg({ ...cfg, feishu: { ...cfg.feishu, verificationToken: e.target.value } })} />
            <Input placeholder={t("bots.feishuEncrypt")} value={cfg.feishu.encryptKey ?? ""}
              onChange={(e) => setCfg({ ...cfg, feishu: { ...cfg.feishu, encryptKey: e.target.value } })} />
          </div>
          <div>
            <p className="mb-1 text-xs text-muted-foreground">{t("bots.style")}</p>
            <Select value={cfg.style} onValueChange={(v) => setCfg({ ...cfg, style: v as BotConfig["style"] })}>
              <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="professional">{t("bots.styleProfessional")}</SelectItem>
                <SelectItem value="concise">{t("bots.styleConcise")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{t("bots.bindings")}</p>
            {cfg.bindings.map((b, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input placeholder={t("bots.externalId")} value={b.externalId}
                  onChange={(e) => {
                    const next = [...cfg.bindings]; next[i] = { ...b, externalId: e.target.value };
                    setCfg({ ...cfg, bindings: next });
                  }} />
                <Select value={String(b.repoId)} onValueChange={(v) => {
                  const next = [...cfg.bindings]; next[i] = { ...b, repoId: Number(v) };
                  setCfg({ ...cfg, bindings: next });
                }}>
                  <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
                  <SelectContent>{repos.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.name}</SelectItem>)}</SelectContent>
                </Select>
                <Button variant="ghost" size="sm" onClick={() => setCfg({ ...cfg, bindings: cfg.bindings.filter((_, j) => j !== i) })}>×</Button>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setCfg({ ...cfg, bindings: [...cfg.bindings, { externalId: "", repoId: repos[0]?.id ?? 0 }] })}>
              + {t("bots.addBinding")}
            </Button>
          </div>
          <Button onClick={() => void saveBots()} disabled={busy}><Save className="size-4" />{t("bots.save")}</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><GitPullRequest className="size-4" />{t("bots.gitHost")}</CardTitle>
          <CardDescription>{t("bots.gitHostHint")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <Select value={git.provider} onValueChange={(v) => setGit({ ...git, provider: v as GitConfig["provider"] })}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="github">GitHub</SelectItem>
                <SelectItem value="gitlab">GitLab</SelectItem>
              </SelectContent>
            </Select>
            <Input placeholder={t("bots.selfHostUrl")} value={git.baseUrl ?? ""}
              onChange={(e) => setGit({ ...git, baseUrl: e.target.value })} />
            <Input placeholder="Token" type="password" value={git.token}
              onChange={(e) => setGit({ ...git, token: e.target.value })} />
            <Input placeholder={t("bots.baseBranch")} value={git.baseBranch ?? ""}
              onChange={(e) => setGit({ ...git, baseBranch: e.target.value })} />
          </div>
          <div>
            <p className="mb-1 text-xs text-muted-foreground">{t("bots.repoMapping")}</p>
            <textarea className="h-32 w-full rounded-md border bg-transparent p-2 font-mono text-xs"
              value={gitJson} onChange={(e) => setGitJson(e.target.value)} />
          </div>
          {git.detected && (
            <p className="text-xs text-muted-foreground">
              {t("bots.detected")}: {git.detected.version} · {git.detected.apiBase}
              {git.detected.note ? ` · ${git.detected.note}` : ""}
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void detect()}><RefreshCw className="size-4" />{t("bots.detect")}</Button>
            <Button onClick={() => void saveGit()} disabled={busy}><Save className="size-4" />{t("bots.save")}</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">{t("bots.sessions")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {sessions.length === 0 && <p className="text-sm text-muted-foreground">{t("bots.noSessions")}</p>}
          {sessions.map((s) => (
            <div key={s.id} className="rounded-lg border p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant="outline">#{s.id}</Badge>
                  <Badge variant={s.state === "pr_created" ? "default" : "secondary"}>{s.state}</Badge>
                  <span className="text-xs text-muted-foreground">{s.provider}</span>
                </div>
                <Button variant="ghost" size="sm" onClick={() => void api(`/api/bot-sessions/${s.id}/stop`, { method: "POST" }).then(load)}>
                  <CircleStop className="size-3" />{t("bots.stop")}
                </Button>
              </div>
              <p className="mt-2 font-medium">{s.question}</p>
              {s.answer && <div className="wiki-prose mt-2 max-h-64 overflow-auto text-xs"><Markdown text={s.answer} /></div>}
              {s.options.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {s.options.map((o) => (
                    <Button key={o.id} size="sm" variant="outline" onClick={() => void confirm(s.id, o.id)} disabled={s.state === "pr_created"}>
                      <Check className="size-3" />{o.id}. {o.title}
                    </Button>
                  ))}
                </div>
              )}
              {s.pr_url && <a className="mt-2 inline-flex items-center gap-1 text-xs text-primary hover:underline" href={s.pr_url} target="_blank" rel="noreferrer">
                <ExternalLink className="size-3" />{s.pr_url}
              </a>}
              {s.error && <p className="mt-2 text-xs text-destructive">{s.error}</p>}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
