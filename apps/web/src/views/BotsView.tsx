// Bot 协作：机器人接入（钉钉/飞书）+ 中转 + Git PR/MR + 会话管理。
import { useEffect, useState } from "react";
import { Bot, Check, CircleHelp, CircleStop, Copy, ExternalLink, GitPullRequest, Plus, RefreshCw, Save, Settings2, Trash2 } from "lucide-react";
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "../components/ui/dialog.tsx";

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
  const [allModels, setAllModels] = useState<{ id: string; provider: string }[]>([]);
  const preselectedRepo = Number(localStorage.getItem("openwiki-bots-repo") ?? 0);

  const load = async () => {
    const [b, g, s, m] = await Promise.all([
      api<BotConfig>("/api/settings/bots"),
      api<{ config: GitConfig | null }>("/api/settings/git"),
      api<{ sessions: Session[] }>("/api/bot-sessions"),
      api<{ models: { id: string; provider: string }[] }>("/api/models/all").catch(() => ({ models: [] })),
    ]);
    setAllModels(m.models);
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
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base"><Bot className="size-4" />{t("bots.configure")}</CardTitle>
            <CardDescription>{t("bots.configureHint")}</CardDescription>
          </div>
          <Dialog>
            <DialogTrigger asChild><Button variant="outline" size="sm"><CircleHelp className="size-4" />{t("bots.guide")}</Button></DialogTrigger>
            <DialogContent className="max-h-[80vh] overflow-auto sm:max-w-2xl">
              <DialogHeader>
                <DialogTitle>{t("bots.guideTitle")}</DialogTitle>
                <DialogDescription>{t("bots.guideDesc")}</DialogDescription>
              </DialogHeader>
              <div className="space-y-3 text-sm">
                <div>
                  <p className="font-medium">{t("bots.guideFeishu")}</p>
                  <a className="text-primary hover:underline" target="_blank" rel="noreferrer" href="https://open.feishu.cn/document/home/introduction-to-custom-app/introduction">https://open.feishu.cn/document/home/introduction-to-custom-app/introduction</a>
                  <p className="text-xs text-muted-foreground">{t("bots.guideFeishuSteps")}</p>
                </div>
                <div>
                  <p className="font-medium">{t("bots.guideDingtalk")}</p>
                  <a className="text-primary hover:underline" target="_blank" rel="noreferrer" href="https://open.dingtalk.com/document/orgapp/robot-receive-message">https://open.dingtalk.com/document/orgapp/robot-receive-message</a>
                  <p className="text-xs text-muted-foreground">{t("bots.guideDingtalkSteps")}</p>
                </div>
                <div>
                  <p className="font-medium">{t("bots.guideStream")}</p>
                  <p className="text-xs text-muted-foreground">{t("bots.guideStreamDesc")}</p>
                  <a className="text-xs text-primary hover:underline" target="_blank" rel="noreferrer" href="https://open.feishu.cn/document/cardkit-v1/streaming-updates-openapi-overview">Feishu card streaming</a>
                  {" · "}
                  <a className="text-xs text-primary hover:underline" target="_blank" rel="noreferrer" href="https://open.dingtalk.com/document/development/api-streamingupdate">DingTalk AI card streaming</a>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-3">
            {cfg.bots.map((b, i) => (
              <div key={b.id} className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Input placeholder={t("bots.botName")} value={b.name} className="w-40"
                    onChange={(e) => {
                      const next = [...cfg.bots]; next[i] = { ...b, name: e.target.value };
                      setCfg({ ...cfg, bots: next });
                    }} />
                  <Select value={b.provider} onValueChange={(v) => {
                    const next = [...cfg.bots]; next[i] = { ...b, provider: v as typeof b.provider };
                    setCfg({ ...cfg, bots: next });
                  }}>
                    <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="dingtalk">{t("bots.dingtalk")}</SelectItem>
                      <SelectItem value="feishu">{t("bots.feishu")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={b.scope} onValueChange={(v) => {
                    const next = [...cfg.bots]; next[i] = { ...b, scope: v as typeof b.scope };
                    setCfg({ ...cfg, bots: next });
                  }}>
                    <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="global">{t("bots.scopeGlobal")}</SelectItem>
                      <SelectItem value="bound">{t("bots.scopeBound")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={b.model || "__default"} onValueChange={(v) => {
                    const next = [...cfg.bots]; next[i] = { ...b, model: v === "__default" ? undefined : v };
                    setCfg({ ...cfg, bots: next });
                  }}>
                    <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__default">{t("bots.modelDefault")}</SelectItem>
                      {allModels.map((m) => <SelectItem key={m.id} value={m.id}>{m.id}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={b.enabled}
                    onChange={(e) => { const next = [...cfg.bots]; next[i] = { ...b, enabled: e.target.checked }; setCfg({ ...cfg, bots: next }); }} />{t("bots.enabled")}</label>
                  <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={b.streaming}
                    onChange={(e) => { const next = [...cfg.bots]; next[i] = { ...b, streaming: e.target.checked }; setCfg({ ...cfg, bots: next }); }} />{t("bots.streaming")}</label>
                  <Button variant="ghost" size="sm" onClick={() => setCfg({ ...cfg, bots: cfg.bots.filter((_, j) => j !== i) })}><Trash2 className="size-3" /></Button>
                </div>
                {b.scope === "bound" && (
                  <div className="flex flex-wrap gap-1 pl-1">
                    {repos.map((r) => (
                      <button key={r.id} type="button"
                        className={`rounded-full border px-2 py-0.5 text-xs cursor-pointer ${b.repoIds.includes(r.id) ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"}`}
                        onClick={() => {
                          const ids = b.repoIds.includes(r.id) ? b.repoIds.filter((x) => x !== r.id) : [...b.repoIds, r.id];
                          const next = [...cfg.bots]; next[i] = { ...b, repoIds: ids };
                          setCfg({ ...cfg, bots: next });
                        }}>
                        {r.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setCfg({ ...cfg, bots: [...cfg.bots, {
              id: crypto.randomUUID().slice(0, 8), name: t("bots.newBot"), provider: "feishu",
              scope: "bound", repoIds: preselectedRepo ? [preselectedRepo] : [], enabled: true, streaming: false,
            }] })}>
              <Plus className="size-3.5" />{t("bots.addBot")}
            </Button>
          </div>
          <div>
            <p className="mb-1 text-xs text-muted-foreground">{t("bots.hardRules")}</p>
            <textarea className="h-24 w-full rounded-md border bg-transparent p-2 text-xs"
              placeholder={t("bots.hardRulesHint")}
              value={cfg.hardRules.join("\n")}
              onChange={(e) => setCfg({ ...cfg, hardRules: e.target.value.split("\n").filter(Boolean) })} />
          </div>
          <Button onClick={() => void saveBots()} disabled={busy}><Save className="size-4" />{t("bots.save")}</Button>
        </CardContent>
      </Card>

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
            <Button variant="outline" size="sm" onClick={() => setCfg({ ...cfg, bindings: [...cfg.bindings, { externalId: "", repoId: preselectedRepo || repos[0]?.id || 0 }] })}>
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
