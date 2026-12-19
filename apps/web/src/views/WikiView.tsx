// Wiki 阅读器：目录树 + Markdown 渲染（shiki 代码高亮）+ 生成进度时间线（额度倒计时）。
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlarmClock, BookOpenText, CircleAlert, CircleCheck, CircleDashed, CircleX,
  Bot, ChevronDown, ChevronRight, ChevronUp, Coins, Copy, Download, RefreshCw, Search, Sparkles, Terminal,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { api, type Job, type ModelInfo, type PageMeta, type Repo, type Step } from "../api.ts";
import { RepoStatusBadge } from "../App.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "../components/ui/dialog.tsx";
import { Progress, ScrollArea, Tooltip } from "../components/ui/misc.tsx";
import { cn } from "../lib/utils.ts";

interface RepoDetail {
  repo: Repo;
  pages: PageMeta[];
  jobs: Job[];
}

interface TokenStats { input: number; output: number; total: number; calls: number }
const EMPTY_TOKENS: TokenStats = { input: 0, output: 0, total: 0, calls: 0 };
const fmtTokens = (n: number) => n.toLocaleString();

const MCP_COMMANDS = {
  claude: "claude mcp add --scope user --transport http openwiki http://127.0.0.1:41888/mcp",
  codex: "codex mcp add openwiki --url http://127.0.0.1:41888/mcp",
};

export function WikiView({ repoId, repos, eventLog }: {
  repoId: number; repos: Repo[]; eventLog: { time: string; text: string }[];
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.toLowerCase().startsWith("zh") ? "zh" : "en";
  const pageTitle = (p: PageMeta) => lang === "en" ? (p.title_en || p.title) : p.title;
  const [detail, setDetail] = useState<RepoDetail | null>(null);
  const [activePage, setActivePage] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [tick, setTick] = useState(0);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [leftTab, setLeftTab] = useState<"toc" | "graph" | "git">("toc");
  const [gitInfo, setGitInfo] = useState<{ commits: { hash: string; date: string; subject: string }[]; triggerHash: string } | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState("");
  const graphRef = useRef<HTMLDivElement>(null);
  const initialPagePicked = useRef(false);
  const [retryJob, setRetryJob] = useState<Job | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [recommended, setRecommended] = useState<string | null>(null);
  const [pickedModel, setPickedModel] = useState("");
  const [repoModel, setRepoModel] = useState("");
  const [allModels, setAllModels] = useState<{ id: string }[]>([]);
  const [retryBusy, setRetryBusy] = useState(false);

  const job = detail?.jobs[0] ?? null;
  const repoName = repos.find((r) => r.id === repoId)?.name ?? "";

  const loadDetail = async () => {
    if (repoId < 0) return;
    const d = await api<RepoDetail>(`/api/repos/${repoId}`);
    setDetail(d);
    if (d.jobs.length) {
      const j = await api<{ steps: Step[] }>(`/api/jobs/${d.jobs[0].id}`);
      setSteps(j.steps);
      const jobActive = ["running", "queued", "waiting_quota"].includes(d.jobs[0].status);
      // 只在首次加载时选中第一页；轮询不再改动 activePage，避免意外跳回默认页面
      if (!initialPagePicked.current && !jobActive && d.pages.some((p) => p.status === "done")) {
        const first = d.pages.find((p) => p.status === "done");
        if (first) {
          setActivePage(first.page_key);
          initialPagePicked.current = true;
        }
      }
    }
  };

  // 模型失效时打开选择弹窗：列出当前免费模型，用户选定后带 model 重试
  const openModelDialog = async (j: Job) => {
    setRetryJob(j);
    setPickedModel(j.model ?? "");
    try {
      const d = await api<{ models: ModelInfo[]; recommended: string | null }>("/api/models");
      setModels(d.models);
      setRecommended(d.recommended);
      if (!j.model || !d.models.some((m) => m.id === j.model)) {
        setPickedModel(d.recommended ?? d.models[0]?.id ?? "");
      }
    } catch (e) {
      toast.error(t("wiki.retryFailed", { msg: (e as Error).message }));
    }
  };

  const retryWithModel = async () => {
    if (!retryJob || !pickedModel) return;
    setRetryBusy(true);
    try {
      await api(`/api/jobs/${retryJob.id}/retry`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: pickedModel }),
      });
      toast.success(t("wiki.retryDone"), { description: pickedModel });
      setRetryJob(null);
      void loadDetail();
    } catch (e) {
      toast.error(t("wiki.retryFailed", { msg: (e as Error).message }));
    } finally {
      setRetryBusy(false);
    }
  };

  useEffect(() => {
    setActivePage(null);
    initialPagePicked.current = false;
    setSteps([]);
    void loadDetail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoId]);

  // 知识图谱：用 Mermaid 展示页面的父子关系
  useEffect(() => {
    if (leftTab !== "graph" || !detail?.pages.length || !graphRef.current) return;
    let cancelled = false;
    void (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({
          startOnLoad: false,
          theme: document.documentElement.classList.contains("light") ? "light" : "dark",
          securityLevel: "strict",
        });
        const ids = new Map(detail.pages.map((p) => [p.page_key, p.page_key.replace(/[^A-Za-z0-9_]/g, "_")]));
        const lines = ["flowchart TD"];
        for (const p of detail.pages) {
          lines.push(`  ${ids.get(p.page_key)}["${String(pageTitle(p)).replace(/"/g, "'")}"]`);
        }
        for (const p of detail.pages) {
          if (p.parent_key && ids.has(p.parent_key)) {
            lines.push(`  ${ids.get(p.parent_key)} --> ${ids.get(p.page_key)}`);
          }
        }
        const { svg } = await mermaid.render(`ow-graph-${Date.now()}`, lines.join("\n"));
        if (!cancelled && graphRef.current) {
          graphRef.current.innerHTML = svg;
          const idToKey = new Map([...ids].map(([key, id]) => [id, key]));
          for (const node of Array.from(graphRef.current.querySelectorAll("g.node, g[class*=node], g[id^=flowchart]"))) {
            const el = node as unknown as HTMLElement;
            const label = (el.textContent ?? "").trim();
            // Mermaid 各版本节点 id 结构不同：优先 id 映射，其次用渲染文本匹配页面标题
            const nid = (el.id || "").replace(/^flowchart-/, "").replace(/-\d+$/, "");
            const pageKey = idToKey.get(nid)
              ?? [...idToKey].find(([id]) => el.id.includes(id))?.[1]
              ?? detail?.pages.find((p) => pageTitle(p) === label)?.page_key;
            if (pageKey) {
              el.style.cursor = "pointer";
              el.title = label;
              el.onclick = () => { setActivePage(pageKey); setLeftTab("toc"); };
            }
          }
        }
      } catch { /* 渲染失败时保留空容器 */ }
    })();
    return () => { cancelled = true; };
  }, [leftTab, detail?.pages, lang]);

  // 单知识库模型覆盖（保存到 repo.settings.model）
  useEffect(() => {
    if (repoId < 0) return;
    void Promise.all([
      api<{ model: string }>(`/api/repos/${repoId}/settings`),
      api<{ models: { id: string }[] }>("/api/models/all").catch(() => ({ models: [] })),
    ]).then(([a, m]) => { setRepoModel(a.model ?? ""); setAllModels(m.models); });
  }, [repoId]);

  // Git 树：展示近期提交，并高亮触发本次增量的提交
  useEffect(() => {
    if (leftTab !== "git" || repoId < 0) return;
    void api<{ commits: { hash: string; date: string; subject: string }[]; triggerHash: string }>(
      `/api/repos/${repoId}/commits`,
    ).then(setGitInfo).catch(() => setGitInfo(null));
  }, [leftTab, repoId]);

  // 左右方向键翻页（不在输入框内时）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFindOpen(true);
        return;
      }
      if (el && ["INPUT", "TEXTAREA"].includes(el.tagName)) return;
      if (!detail?.pages.length || !activePage) return;
      const idx = detail.pages.findIndex((p) => p.page_key === activePage);
      if (e.key === "ArrowLeft" && idx > 0) {
        e.preventDefault();
        setActivePage(detail.pages[idx - 1].page_key);
      } else if (e.key === "ArrowRight" && idx >= 0 && idx < detail.pages.length - 1) {
        e.preventDefault();
        setActivePage(detail.pages[idx + 1].page_key);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, activePage]);

  // 任务从结束态重新进入活动态（重试/重新生成）时，回到进度视图而不是停在旧页面
  const prevJobStatus = useRef<string | null>(null);
  useEffect(() => {
    const status = job?.status ?? null;
    const isActive = !!status && ["running", "queued", "waiting_quota"].includes(status);
    const wasActive = !!prevJobStatus.current && ["running", "queued", "waiting_quota"].includes(prevJobStatus.current);
    if (isActive && !wasActive) setActivePage(null);
    prevJobStatus.current = status;
  }, [job?.status]);

  // 始终轮询：否则任务从完成态重新进入活动态（重试）时，UI 永远发现不了状态变化
  useEffect(() => {
    if (!job) return;
    const active = ["running", "queued", "waiting_quota"].includes(job.status);
    const t = setInterval(() => {
      void loadDetail();
      setTick((x) => x + 1);
    }, active ? 2000 : 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.status, job?.id]);

  const progress = useMemo(() => {
    if (!job) return { pct: 0, current: "", done: 0, total: 0, tokens: EMPTY_TOKENS };
    const p = JSON.parse(job.progress_json || "{}") as {
      pct?: number; current?: string; done?: number; total?: number; tokens?: Partial<TokenStats>;
    };
    const total = p.total ?? steps.length ?? 0;
    const done = p.done ?? steps.filter((s) => s.status === "done").length;
    const tokens: TokenStats = {
      input: p.tokens?.input ?? 0,
      output: p.tokens?.output ?? 0,
      total: p.tokens?.total ?? 0,
      calls: p.tokens?.calls ?? 0,
    };
    return { pct: total ? Math.round((done / total) * 100) : 0, current: p.current ?? "", done, total, tokens };
  }, [job, steps]);

  if (repoId < 0) {
    return (
      <div className="grid h-full place-items-center">
        <div className="flex max-w-sm flex-col items-center gap-3 rounded-xl border border-dashed p-10 text-center">
          <BookOpenText className="size-8 text-muted-foreground" />
          <div className="font-medium">{t("wiki.emptyTitle")}</div>
          <p className="text-sm text-muted-foreground">{t("wiki.emptyDesc")}</p>
        </div>
      </div>
    );
  }
  if (!detail) return <div className="grid h-full place-items-center text-sm text-muted-foreground">{t("wiki.loading")}</div>;

  const repo = detail.repo;

  return (
    <div className="flex h-full">
      {/* 目录 + 任务面板 */}
      <aside className="flex w-72 shrink-0 flex-col border-r bg-sidebar/50">
        <div className="px-4 pt-5 pb-2">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold">{repo.name}</span>
            <RepoStatusBadge status={repo.status} />
          </div>
          <Select
            value={repoModel || "__default"}
            onValueChange={(v) => {
              const model = v === "__default" ? "" : v;
              setRepoModel(model);
              void api(`/api/repos/${repoId}/settings`, {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ model }),
              }).then(() => toast.success(t("wiki.repoModelSaved"))).catch((e) => toast.error((e as Error).message));
            }}
          >
            <SelectTrigger className="mt-2 h-7 w-full text-[11px]" aria-label={t("wiki.repoModel")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default">{t("wiki.repoModelDefault")}</SelectItem>
              {allModels.map((m) => <SelectItem key={m.id} value={m.id}>{m.id}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-1 px-3 pb-2">
          <Button size="sm" variant={leftTab === "toc" ? "default" : "outline"} className="flex-1" onClick={() => setLeftTab("toc")}>
            {t("wiki.tocTab")}
          </Button>
          <Button size="sm" variant={leftTab === "graph" ? "default" : "outline"} className="flex-1" onClick={() => setLeftTab("graph")}>
            {t("wiki.graphTab")}
          </Button>
          <Button size="sm" variant={leftTab === "git" ? "default" : "outline"} className="flex-1" onClick={() => setLeftTab("git")}>
            Git
          </Button>
        </div>
        <ScrollArea className="flex-1 px-3">
          {leftTab === "git" ? (
            <div className="space-y-2 pb-4 text-xs">
              <p className="font-medium text-foreground">{t("wiki.gitTree")}</p>
              {!gitInfo?.commits.length && <p className="text-muted-foreground">{t("wiki.noCommits")}</p>}
              {gitInfo?.commits.map((c) => {
                const triggered = gitInfo.triggerHash && c.hash.startsWith(gitInfo.triggerHash);
                return (
                  <div key={c.hash} className={cn(
                    "rounded-md border p-2",
                    triggered && "border-primary bg-primary/10 text-foreground",
                  )}>
                    <div className="flex items-center gap-2">
                      <code className="font-mono text-[11px]">{c.hash.slice(0, 8)}</code>
                      <span className="text-muted-foreground">{c.date}</span>
                      {triggered && <Badge className="ml-auto text-[10px]">{t("wiki.triggeredSync")}</Badge>}
                    </div>
                    <p className="mt-1 break-words">{c.subject}</p>
                  </div>
                );
              })}
            </div>
          ) : (
          <nav className="space-y-0.5 pb-4">
            {(() => {
              const topPages = detail.pages.filter(
                (p) => !p.parent_key || !detail.pages.some((x) => x.page_key === p.parent_key),
              );
              const childrenOf = (key: string) => detail.pages.filter((p) => p.parent_key === key);
              const pageButton = (p: PageMeta, depth: number) => (
                <button
                  key={p.page_key}
                  style={{ paddingLeft: 10 + depth * 18 }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md py-1.5 pr-2.5 text-left text-sm transition-colors cursor-pointer",
                    activePage === p.page_key
                      ? "bg-primary/12 font-medium text-primary"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                    p.status !== "done" && "opacity-60",
                  )}
                  onClick={() => setActivePage(p.page_key)}
                  disabled={p.status !== "done"}
                >
                  {p.status === "done"
                    ? <CircleCheck className="size-3.5 shrink-0 text-primary/70" />
                    : <CircleDashed className="size-3.5 shrink-0" />}
                  <span className="truncate">{pageTitle(p)}</span>
                </button>
              );
              const renderPage = (p: PageMeta, depth: number): React.ReactNode => {
                const kids = childrenOf(p.page_key);
                const isCollapsed = collapsed.has(p.page_key);
                return (
                  <div key={p.page_key}>
                    <div className="flex items-center gap-0.5">
                      {kids.length > 0 && (
                        <button
                          type="button"
                          aria-label={isCollapsed ? t("wiki.expand") : t("wiki.collapse")}
                          className="shrink-0 rounded p-1 text-muted-foreground/70 cursor-pointer hover:bg-accent hover:text-foreground"
                          onClick={() => setCollapsed((prev) => {
                            const next = new Set(prev);
                            if (next.has(p.page_key)) next.delete(p.page_key);
                            else next.add(p.page_key);
                            return next;
                          })}
                        >
                          {isCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                        </button>
                      )}
                      <div className="min-w-0 flex-1">{pageButton(p, depth)}</div>
                    </div>
                    {!isCollapsed && kids.map((kid) => renderPage(kid, depth + 1))}
                  </div>
                );
              };
              return topPages.map((p) => renderPage(p, 0));
            })()}
            {detail.pages.length === 0 && <p className="px-2 py-4 text-xs text-muted-foreground">{t("wiki.structurePending")}</p>}
          </nav>
          )}
        </ScrollArea>
        {job && (
          <JobPanel
            job={job}
            steps={steps}
            progress={progress}
            eventLog={eventLog}
            onRetry={() => void loadDetail()}
            onPickModel={() => { void openModelDialog(job); }}
          />
        )}
      </aside>

      {/* 内容 */}
      <ScrollArea className="flex-1">
        <div className={cn("mx-auto px-10 py-8", leftTab === "graph" ? "max-w-5xl" : "max-w-3xl")}>
          {leftTab === "graph" ? (
            <>
              <h1 className="text-2xl font-semibold tracking-tight">{t("wiki.graphTab")}</h1>
              <p className="mt-1 text-sm text-muted-foreground">{t("wiki.graphHint")} · {t("wiki.graphClickHint")}</p>
              <div ref={graphRef} className="mt-6 min-h-[460px] w-full" />
            </>
          ) : activePage ? (
            <PageReader
              repoId={repoId}
              pageKey={activePage}
              pages={detail.pages}
              onNavigate={setActivePage}
              findText={findText}
              findOpen={findOpen}
              onFindOpenChange={setFindOpen}
              onFindTextChange={setFindText}
            />
          ) : (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-12 text-center">
              <BookOpenText className="size-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">{t("wiki.pickPage")}</p>
              <div className="w-72">
                <Progress value={progress.pct} />
                <p className="mt-2 text-xs text-muted-foreground">{progress.pct}% · {progress.current || "…"}</p>
              </div>
            </div>
          )}
        </div>
      </ScrollArea>

      <Dialog open={retryJob !== null} onOpenChange={(v) => !v && setRetryJob(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("wiki.chooseModelTitle")}</DialogTitle>
            <DialogDescription>{t("wiki.chooseModelDesc")}</DialogDescription>
          </DialogHeader>
          <div className="max-h-72 space-y-1.5 overflow-y-auto">
            {models.map((m) => (
              <button
                key={m.id}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors",
                  pickedModel === m.id ? "border-primary bg-primary/10" : "hover:bg-accent",
                )}
                onClick={() => setPickedModel(m.id)}
              >
                <span className="flex-1 truncate font-mono">{m.id}</span>
                {m.id === recommended && (
                  <Badge variant="success" className="gap-1"><Sparkles className="size-3" />{t("wiki.recBadge")}</Badge>
                )}
              </button>
            ))}
            {models.length === 0 && (
              <p className="py-6 text-center text-xs text-muted-foreground">{t("wiki.modelsLoading")}</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRetryJob(null)}>{t("common.cancel")}</Button>
            <Button disabled={retryBusy || !pickedModel} onClick={() => void retryWithModel()}>
              <RefreshCw className={retryBusy ? "animate-spin" : ""} />
              {retryBusy ? t("wiki.retrying") : t("wiki.retry")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function JobPanel({ job, steps, progress, eventLog, onRetry, onPickModel }: {
  job: Job;
  steps: Step[];
  progress: { pct: number; current: string; done: number; total: number; tokens: TokenStats };
  eventLog: { time: string; text: string }[];
  onRetry: () => void;
  onPickModel: () => void;
}) {
  const { t } = useTranslation();
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  return (
    <div className="border-t px-4 py-3">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          className="flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground"
          onClick={() => setPanelCollapsed((v) => !v)}
          aria-label={panelCollapsed ? t("wiki.expand") : t("wiki.collapse")}
        >
          {panelCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          <span className="font-mono text-xs">{t("wiki.jobLabel", { kind: job.kind, id: job.id })}</span>
        </button>
        <JobStatusChip status={job.status} />
      </div>
      <Progress value={progress.pct} className={job.status === "waiting_quota" ? "opacity-90 [&>[data-slot=indicator]]:bg-chart-2" : ""} />
      <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
        <span className="truncate">{progress.current || "…"}</span>
        <span className="font-mono">{progress.done}/{progress.total}</span>
      </div>

      {!panelCollapsed && (<>
      {job.status === "waiting_quota" && job.resume_at && <QuotaCountdown resumeAt={job.resume_at} />}

      {progress.tokens.calls > 0 && (
        <div className="mt-3 flex items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1.5 text-xs text-muted-foreground">
          <Coins className="size-3.5 shrink-0 text-primary/80" />
          <span>{t("wiki.tokenUsage", {
            input: fmtTokens(progress.tokens.input),
            output: fmtTokens(progress.tokens.output),
            total: fmtTokens(progress.tokens.total),
            calls: progress.tokens.calls,
          })}</span>
        </div>
      )}

      <div className="mt-3 space-y-0.5">
        {steps.map((s) => (
          <div
            key={s.id}
            className={cn(
              "flex items-center gap-2 rounded-md px-2 py-1 text-xs",
              s.status === "running" && "bg-primary/10",
              s.status === "waiting_quota" && "bg-chart-2/10",
              s.status === "error" && "bg-destructive/10",
            )}
          >
            {s.status === "done" ? <CircleCheck className="size-3.5 shrink-0 text-primary" />
              : s.status === "running" ? <CircleDashed className="size-3.5 shrink-0 animate-spin text-primary" />
              : s.status === "waiting_quota" ? <AlarmClock className="size-3.5 shrink-0 text-chart-2" />
              : s.status === "error" ? <CircleX className="size-3.5 shrink-0 text-destructive" />
              : <CircleDashed className="size-3.5 shrink-0 text-muted-foreground/50" />}
            <span className="flex-1 truncate text-muted-foreground">{localizedStepTitle(s, t)}</span>
            {s.error && (
              <Tooltip content={s.error}>
                <CircleAlert className="size-3.5 cursor-help text-destructive" />
              </Tooltip>
            )}
          </div>
        ))}
      </div>

      {job.model && (
        <div className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="font-mono">{job.model.split("/")[1]}</span>
          {job.always_recommended === 1 && (
            <Badge variant="success" className="gap-1"><Sparkles className="size-3" />{t("wiki.autoFollowRec")}</Badge>
          )}
          {job.enhance === 1 && (
            <Badge variant="warning" className="gap-1"><BookOpenText className="size-3" />{t("wiki.enhanceMode")}</Badge>
          )}
        </div>
      )}

      {eventLog.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[11px] text-muted-foreground">{t("wiki.eventLog")}（{eventLog.length}）</summary>
          <div className="mt-1 max-h-28 space-y-0.5 overflow-auto">
            {eventLog.map((e, i) => (
              <div key={i} className="font-mono text-[10px] leading-relaxed text-muted-foreground">
                <span className="opacity-60">{e.time}</span> {e.text}
              </div>
            ))}
          </div>
        </details>
      )}

      <div className="mt-2 flex items-center gap-1.5">
        <span className="text-[11px] text-muted-foreground">{t("wiki.mcpClients")}</span>
        <Tooltip content={MCP_COMMANDS.claude}>
          <button
            type="button"
            aria-label="Claude Code"
            className="rounded-md p-1 text-muted-foreground/80 cursor-pointer transition-colors hover:bg-accent hover:text-foreground"
            onClick={() => void (async () => {
              try {
                await navigator.clipboard.writeText(MCP_COMMANDS.claude);
                toast.success(t("wiki.cmdCopied"), { description: "Claude Code" });
              } catch { toast.error(t("wiki.copyFailed")); }
            })()}
          >
            <Terminal className="size-3.5" />
          </button>
        </Tooltip>
        <Tooltip content={MCP_COMMANDS.codex}>
          <button
            type="button"
            aria-label="Codex"
            className="rounded-md p-1 text-muted-foreground/80 cursor-pointer transition-colors hover:bg-accent hover:text-foreground"
            onClick={() => void (async () => {
              try {
                await navigator.clipboard.writeText(MCP_COMMANDS.codex);
                toast.success(t("wiki.cmdCopied"), { description: "Codex" });
              } catch { toast.error(t("wiki.copyFailed")); }
            })()}
          >
            <Bot className="size-3.5" />
          </button>
        </Tooltip>
      </div>

      {["error", "model_expired", "waiting_quota", "needs_attention"].includes(job.status) && (
        <Button
          variant="outline"
          size="sm"
          className="mt-3 w-full"
          onClick={job.status === "model_expired" ? onPickModel : onRetry}
        >
          <RefreshCw />{job.status === "model_expired" ? t("wiki.retryWithNewModel") : t("wiki.retry")}
        </Button>
      )}
      </>)}
    </div>
  );
}

function localizedStepTitle(s: Step, t: (k: string, o?: Record<string, unknown>) => string): string {
  switch (s.kind) {
    case "ingest": return t("steps.ingest");
    case "structure": return t("steps.structure");
    case "index": return t("steps.index");
    case "page": {
      const stored = s.title.replace(/^生成页面：/, "").replace(/^Generate page: /, "");
      return t("steps.page", { title: stored });
    }
    default: return s.title;
  }
}

function JobStatusChip({ status }: { status: string }) {
  const { t } = useTranslation();
  const map: Record<string, { variant: "success" | "warning" | "destructive" | "muted" | "secondary"; label: string }> = {
    done: { variant: "success", label: t("jobStatus.done") },
    running: { variant: "success", label: t("jobStatus.running") },
    queued: { variant: "secondary", label: t("jobStatus.queued") },
    waiting_quota: { variant: "warning", label: t("jobStatus.waiting_quota") },
    model_expired: { variant: "destructive", label: t("jobStatus.model_expired") },
    needs_attention: { variant: "destructive", label: t("jobStatus.needs_attention") },
    error: { variant: "destructive", label: t("jobStatus.error") },
    cancelled: { variant: "muted", label: t("jobStatus.cancelled") },
  };
  const s = map[status] ?? { variant: "muted" as const, label: status };
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

function QuotaCountdown({ resumeAt }: { resumeAt: string }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const remain = Math.max(0, new Date(resumeAt).getTime() - now);
  const h = Math.floor(remain / 3_600_000);
  const m = Math.floor((remain % 3_600_000) / 60_000);
  const s = Math.floor((remain % 60_000) / 1000);
  return (
    <div className="mt-3 flex items-start gap-2 rounded-lg border border-chart-2/40 bg-chart-2/10 px-3 py-2.5 text-xs text-muted-foreground">
      <AlarmClock className="mt-0.5 size-4 shrink-0 text-chart-2" />
      <span>
        {t("wiki.quotaWaiting")}<strong className="font-mono text-foreground">{h}h{String(m).padStart(2, "0")}m{String(s).padStart(2, "0")}s</strong>{t("wiki.quotaAutoResume")}
      </span>
    </div>
  );
}

function PageReader({ repoId, pageKey, pages, onNavigate, findText, findOpen, onFindOpenChange, onFindTextChange }: {
  repoId: number; pageKey: string; pages: PageMeta[]; onNavigate: (key: string) => void;
  findText: string; findOpen: boolean;
  onFindOpenChange: (v: boolean) => void; onFindTextChange: (v: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.toLowerCase().startsWith("zh") ? "zh" : "en";
  const [md, setMd] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [progress, setProgress] = useState(0);
  const feedbackKey = `ow-fb-${repoId}-${pageKey}`;
  const [feedback, setFeedback] = useState<"up" | "down" | null>(() =>
    (localStorage.getItem(feedbackKey) as "up" | "down" | null));
  const bodyRef = useRef<HTMLDivElement>(null);
  const [findCount, setFindCount] = useState(0);
  const findIndex = useRef(0);

  useEffect(() => {
    setMd(null);
    setError(null);
    setCopied(false);
    api<{ page: { title: string; content_md: string | null } }>(
      `/api/repos/${repoId}/pages/${encodeURIComponent(pageKey)}?lang=${lang}`,
    ).then((d) => {
      setTitle(d.page.title);
      setMd(d.page.content_md);
    }).catch((e) => setError((e as Error).message));
  }, [repoId, pageKey, lang]);

  // 页内查找结果计数与当前项高亮
  useEffect(() => {
    const marks = Array.from(bodyRef.current?.querySelectorAll("mark.ow-find") ?? []);
    setFindCount(marks.length);
    findIndex.current = 0;
    marks.forEach((m, i) => m.classList.toggle("ow-find-active", i === 0));
  }, [findText, md]);

  const gotoFind = (dir: 1 | -1) => {
    const marks = Array.from(bodyRef.current?.querySelectorAll("mark.ow-find") ?? []);
    if (!marks.length) return;
    findIndex.current = (findIndex.current + dir + marks.length) % marks.length;
    marks.forEach((m, i) => m.classList.toggle("ow-find-active", i === findIndex.current));
    marks[findIndex.current].scrollIntoView({ behavior: "smooth", block: "center" });
  };

  // 阅读进度（页面滚动百分比）
  useEffect(() => {
    const update = () => {
      const el = document.documentElement;
      const max = el.scrollHeight - el.clientHeight;
      setProgress(max > 0 ? Math.min(100, Math.round((el.scrollTop / max) * 100)) : 100);
    };
    window.addEventListener("scroll", update, { passive: true });
    update();
    return () => window.removeEventListener("scroll", update);
  }, [md]);

  // 从正文标题生成页内目录（与 Markdown 组件生成的锚点 id 一致）
  const headings = useMemo(() => {
    if (!md) return [] as { id: string; title: string; level: number }[];
    const out: { id: string; title: string; level: number }[] = [];
    const used = new Set<string>();
    for (const line of md.split("\n")) {
      const m = /^(#{2,3})\s+(.+)$/.exec(line.trim());
      if (!m) continue;
      const text = m[2].replace(/[`*_]/g, "").trim();
      const base = text.replace(/[^\w\u4e00-\u9fa5]+/g, "-").replace(/^-+|-+$/g, "") || "section";
      let id = base;
      let n = 2;
      while (used.has(id)) id = `${base}-${n++}`;
      used.add(id);
      out.push({ id, title: text, level: m[1].length });
    }
    return out;
  }, [md]);

  const idx = pages.findIndex((p) => p.page_key === pageKey);
  const prev = idx > 0 ? pages[idx - 1] : null;
  const next = idx >= 0 && idx < pages.length - 1 ? pages[idx + 1] : null;

  const copy = async () => {
    if (!md) return;
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* 剪贴板不可用则忽略 */ }
  };

  const exportAll = async () => {
    try {
      const d = await api<{ markdown: string; filename: string }>(
        `/api/repos/${repoId}/export.md?lang=${lang}`,
      );
      const blob = new Blob([d.markdown], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = d.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(t("wiki.exported"), { description: d.filename });
    } catch (e) {
      toast.error(t("wiki.copyFailed"), { description: (e as Error).message });
    }
  };

  if (error) return <p className="text-sm text-destructive">{t("wiki.loadFailed", { msg: error })}</p>;
  return (
    <article>
      <div className="sticky top-0 z-20 -mt-8 mb-2 h-0.5 w-full bg-transparent">
        <div className="h-full bg-primary transition-[width] duration-150" style={{ width: `${progress}%` }} />
      </div>
      {md === null ? (
        <p className="text-sm text-muted-foreground">{t("wiki.rendering")}</p>
      ) : (
        <>
          <div className="mb-5 flex items-start justify-between gap-3 rounded-lg border bg-card px-3 py-2">
            <details className="min-w-0 flex-1">
              <summary className="cursor-pointer text-xs font-medium">{t("wiki.toc")}（{headings.length}）</summary>
              {headings.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {headings.map((h) => (
                    <li key={h.id} className={h.level === 3 ? "pl-4" : ""}>
                      <a href={`#${h.id}`} className="text-xs text-primary hover:underline">{h.title}</a>
                    </li>
                  ))}
                </ul>
              )}
            </details>
            <div className="flex shrink-0 items-center gap-1.5">
              {findOpen && (
                <>
                  <Input
                    value={findText}
                    onChange={(e) => onFindTextChange(e.target.value)}
                    placeholder={t("wiki.findPlaceholder")}
                    className="h-7 w-36 text-xs"
                    autoFocus
                  />
                  <span className="whitespace-nowrap text-[11px] text-muted-foreground">
                    {findCount ? `${findIndex.current + 1}/${findCount}` : "0"}
                  </span>
                  <Button variant="outline" size="icon-sm" title={t("wiki.findPrev")} onClick={() => gotoFind(-1)}><ChevronUp className="size-3.5" /></Button>
                  <Button variant="outline" size="icon-sm" title={t("wiki.findNext")} onClick={() => gotoFind(1)}><ChevronDown className="size-3.5" /></Button>
                </>
              )}
              <Button variant="outline" size="sm" onClick={() => {
                onFindOpenChange(!findOpen);
                if (findOpen) onFindTextChange("");
              }}>
                <Search className="size-3.5" />{t("wiki.find")}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void copy()}>
                <Copy />{copied ? t("wiki.copied") : t("wiki.copyPage")}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void exportAll()}>
                <Download />{t("wiki.exportAll")}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void api<{ html: string; filename: string }>(
                `/api/repos/${repoId}/export.html?lang=${lang}`,
              ).then((d) => {
                const url = URL.createObjectURL(new Blob([d.html], { type: "text/html;charset=utf-8" }));
                const a = document.createElement("a");
                a.href = url; a.download = d.filename; a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              })}>
                <Download />{t("wiki.exportHtml")}
              </Button>
            </div>
          </div>
          <div ref={bodyRef}><Markdown text={md} repoId={repoId} findText={findText} /></div>
          <div className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
            <span>{t("wiki.feedbackHint")}</span>
            {(["up", "down"] as const).map((v) => (
              <button
                key={v}
                className={`cursor-pointer rounded-full border px-2 py-0.5 ${feedback === v ? "border-primary bg-primary/10 text-primary" : "hover:bg-accent"}`}
                onClick={() => {
                  const next = feedback === v ? null : v;
                  setFeedback(next);
                  if (next) localStorage.setItem(feedbackKey, next);
                  else localStorage.removeItem(feedbackKey);
                }}
              >
                {v === "up" ? "👍" : "👎"} {v === "up" ? t("wiki.helpful") : t("wiki.notHelpful")}
              </button>
            ))}
          </div>
          <div className="mt-10 flex items-center justify-between gap-3 border-t pt-4 text-xs">
            {prev ? (
              <button className="cursor-pointer text-primary hover:underline" onClick={() => onNavigate(prev.page_key)}>
                ← {t("wiki.prevPage")}：{lang === "en" ? (prev.title_en || prev.title) : prev.title}
              </button>
            ) : <span />}
            {next ? (
              <button className="cursor-pointer text-primary hover:underline" onClick={() => onNavigate(next.page_key)}>
                {t("wiki.nextPage")}：{lang === "en" ? (next.title_en || next.title) : next.title} →
              </button>
            ) : <span />}
          </div>
        </>
      )}
      {title && <p className="sr-only">{title}</p>}
    </article>
  );
}
