// 工作台概览：全局统计、最近任务与机器人会话、快捷入口。
import { useEffect, useState } from "react";
import { Activity, BookOpen, Bot, CircleCheck, Database, GitPullRequest, Layers, Plus, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api, type Repo } from "../api.ts";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card.tsx";

interface Dashboard {
  repos: number; ready: number; pages: number; chunks: number;
  jobs: number; sessions: number; prs: number;
  byStatus: { status: string; n: number }[];
  recentJobs: { id: number; repo_id: number; status: string; kind: string; enhance: number; created_at: string; repo_name: string | null }[];
  recentSessions: { id: number; repo_id: number; question: string; state: string; pr_url: string | null; created_at: string }[];
}

export function DashboardView({ repos, onOpen, onAdd, onBots, onRepos }: {
  repos: Repo[];
  onOpen: (repoId: number) => void;
  onAdd: () => void;
  onBots: () => void;
  onRepos: () => void;
}) {
  const { t } = useTranslation();
  const [d, setD] = useState<Dashboard | null>(null);
  useEffect(() => { void api<Dashboard>("/api/dashboard").then(setD); }, []);

  const stats = [
    { icon: BookOpen, label: t("dash.wikis"), value: d ? `${d.ready}/${d.repos}` : "—", hint: t("dash.readyTotal") },
    { icon: Layers, label: t("dash.pages"), value: d?.pages ?? "—", hint: t("dash.generatedPages") },
    { icon: Database, label: t("dash.chunks"), value: d?.chunks ?? "—", hint: t("dash.indexChunks") },
    { icon: Activity, label: t("dash.jobs"), value: d?.jobs ?? "—", hint: t("dash.totalJobs") },
    { icon: Bot, label: t("dash.sessions"), value: d?.sessions ?? "—", hint: t("dash.botSessions") },
    { icon: GitPullRequest, label: t("dash.prs"), value: d?.prs ?? "—", hint: t("dash.createdPRs") },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-10 py-8">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><Sparkles className="size-5 text-primary" />{t("dash.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("dash.subtitle")}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onRepos}>{t("dash.manage")}</Button>
          <Button onClick={onAdd}><Plus />{t("dash.addRepo")}</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardContent className="p-4">
              <div className="flex items-center gap-2 text-xs text-muted-foreground"><s.icon className="size-3.5" />{s.label}</div>
              <div className="mt-2 text-2xl font-semibold">{s.value}</div>
              <div className="mt-1 text-[11px] text-muted-foreground">{s.hint}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">{t("dash.recentRepos")}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {repos.slice(0, 5).map((r) => (
              <button key={r.id} onClick={() => onOpen(r.id)} className="flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-sm cursor-pointer hover:bg-accent">
                <span className="flex items-center gap-2"><BookOpen className="size-3.5 text-primary" />{r.name}</span>
                <Badge variant={r.status === "ready" ? "success" : "secondary"}>{r.status}</Badge>
              </button>
            ))}
            {repos.length === 0 && <p className="text-sm text-muted-foreground">{t("dash.noRepos")}</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">{t("dash.recentJobs")}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {(d?.recentJobs ?? []).map((j) => (
              <div key={j.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="min-w-0 truncate">#{j.id} {j.repo_name} · {j.kind}{j.enhance ? " · enhance" : ""}</span>
                <Badge variant={j.status === "done" ? "success" : "secondary"} className="shrink-0">{j.status}</Badge>
              </div>
            ))}
            {!d?.recentJobs.length && <p className="text-sm text-muted-foreground">{t("dash.noJobs")}</p>}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">{t("dash.recentSessions")}</CardTitle>
            <CardDescription>{t("dash.sessionHint")}</CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={onBots}><Bot className="size-3.5" />{t("dash.botSettings")}</Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {(d?.recentSessions ?? []).map((s) => (
            <div key={s.id} className="flex items-center gap-2 rounded-md border px-3 py-2 text-xs">
              <CircleCheck className="size-3.5 shrink-0 text-primary" />
              <span className="min-w-0 flex-1 truncate">{s.question}</span>
              <Badge variant="outline">{s.state}</Badge>
              {s.pr_url && <a href={s.pr_url} target="_blank" rel="noreferrer" className="text-primary hover:underline">PR</a>}
            </div>
          ))}
          {!d?.recentSessions.length && <p className="text-sm text-muted-foreground">{t("dash.noSessions")}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
