// App 壳：侧边导航（lucide 图标）+ 视图路由 + SSE 全局事件 + sonner toast。
import { useEffect, useState, useCallback } from "react";
import {
  CircleAlert, CircleCheck, CircleDashed, CircleMinus,
  Bot, Cpu, Database, Download, FolderPlus, Globe, LayoutDashboard, Library, Lock, MessageSquare, Palette, RefreshCw, Scale, Search, Trash2, Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { LANGS, setLang, currentLang, type Lang } from "./i18n/index.ts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/select.tsx";
import { api, openEvents, type Repo } from "./api.ts";
import { Badge } from "./components/ui/badge.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/dialog.tsx";
import { Button } from "./components/ui/button.tsx";
import { Progress, Separator } from "./components/ui/misc.tsx";
import { WikiView } from "./views/WikiView.tsx";
import { SearchView } from "./views/SearchView.tsx";
import { ModelsView } from "./views/ModelsView.tsx";
import { SetupView } from "./views/SetupView.tsx";
import { LicensesView } from "./views/LicensesView.tsx";
import { ReposView } from "./views/ReposView.tsx";
import { BotsView } from "./views/BotsView.tsx";
import { DashboardView } from "./views/DashboardView.tsx";
import { WikiSettingsView } from "./views/WikiSettingsView.tsx";
import { AskView } from "./views/AskView.tsx";
import { AddRepoDialog } from "./views/AddRepoDialog.tsx";
import { checkForUpdate, downloadAndInstall, type UpdateInfo, type DownloadProgress } from "./updater.ts";
import { isDesktop } from "./env.ts";
import {
  ACCENTS, currentAccent, currentMode, setAccent, setMode, type AccentKey, type ThemeMode,
} from "./theme.ts";
import { getVersion } from "@tauri-apps/api/app";

declare const __BUILD_DATE__: string;

export type View =
  | { kind: "dashboard" }
  | { kind: "wiki"; repoId: number }
  | { kind: "search" }
  | { kind: "ask" }
  | { kind: "models" }
  | { kind: "repos" }
  | { kind: "setup" }
  | { kind: "licenses" }
  | { kind: "bots" }
  | { kind: "repoSettings"; repoId: number };

function fmtBytes(n: number): string {
  if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
  if (n >= 1024) return (n / 1024).toFixed(0) + " KB";
  return n + " B";
}

export function RepoStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  const map: Record<string, { variant: "success" | "warning" | "destructive" | "muted"; label: string; icon: React.ReactNode }> = {
    ready: { variant: "success", label: t("repoStatus.ready"), icon: <CircleCheck /> },
    generating: { variant: "warning", label: t("repoStatus.generating"), icon: <CircleDashed className="animate-spin" /> },
    ingested: { variant: "warning", label: t("repoStatus.ingested"), icon: <CircleDashed /> },
    error: { variant: "destructive", label: t("repoStatus.error"), icon: <CircleAlert /> },
    new: { variant: "muted", label: t("repoStatus.new"), icon: <CircleMinus /> },
  };
  const s = map[status] ?? { variant: "muted" as const, label: status, icon: <CircleMinus /> };
  return <Badge variant={s.variant} className="min-w-[3.75rem] justify-center">{s.icon}{s.label}</Badge>;
}

export function App() {
  const { t } = useTranslation();
  const [repos, setRepos] = useState<Repo[]>([]);
  const [view, setView] = useState<View>({ kind: "dashboard" });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [deletingRepo, setDeletingRepo] = useState<Repo | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>(currentMode());
  const [accent, setAccentState] = useState<AccentKey>(currentAccent());
  const [eventLog, setEventLog] = useState<{ time: string; text: string }[]>([]);
  const [appVersion, setAppVersion] = useState<string>("");
  const [updateState, setUpdateState] = useState<
    | { phase: "idle" }
    | { phase: "checking" }
    | { phase: "up-to-date" }
    | { phase: "available"; info: UpdateInfo }
    | { phase: "downloading"; progress: DownloadProgress }
    | { phase: "error"; message: string }
  >({ phase: "idle" });

  const checkUpdate = useCallback(async (auto = false) => {
    if (!isDesktop()) {
      if (!auto) toast.info(t("update.desktopOnly"), { description: t("update.desktopOnlyHint") });
      return;
    }
    setUpdateState({ phase: "checking" });
    try {
      const info = await checkForUpdate();
      if (!info) {
        setUpdateState({ phase: "up-to-date" });
        if (!auto) toast.success(t("update.upToDate"), { description: t("update.upToDateHint") });
        return;
      }
      setUpdateState({ phase: "available", info });
      toast.info(t("update.foundToast", { version: info.version }));
    } catch (e) {
      setUpdateState({ phase: "error", message: (e as Error).message });
      if (!auto) toast.error(t("update.checkFailed"), { description: (e as Error).message });
    }
  }, [t]);

  const installUpdate = useCallback(async () => {
    setUpdateState({ phase: "downloading", progress: { downloaded: 0, total: null } });
    try {
      await downloadAndInstall((progress) => setUpdateState({ phase: "downloading", progress }));
    } catch (e) {
      setUpdateState({ phase: "error", message: (e as Error).message });
      toast.error(t("update.installFailed"), { description: (e as Error).message });
    }
  }, [t]);

  useEffect(() => {
    if (!isDesktop()) return;
    getVersion().then((v) => setAppVersion(v)).catch(() => {});
    void checkUpdate(true);
  }, [checkUpdate]);

  const refreshRepos = useCallback(async (autoSelect = true) => {
    try {
      const d = await api<{ repos: Repo[] }>("/api/repos");
      setRepos(d.repos);
      setView((v) => {
        if (autoSelect && v.kind === "wiki" && v.repoId === -1 && d.repos.length > 0) {
          return { kind: "wiki", repoId: d.repos[0].id };
        }
        return v;
      });
    } catch (e) {
      toast.error(t("toast.loadReposFailed"), { description: (e as Error).message });
    }
  }, []);

  // 初次挂载即读取已有仓库（否则已有 DB 的桌面应用会停在空态，直到下一次 SSE 事件）
  useEffect(() => {
    void refreshRepos();
  }, [refreshRepos]);

  // 删除后关闭正在查看的库；刷新时不自动选中其它库，否则右侧会“跳到”另一篇 wiki
  const closeDeletedRepo = useCallback((repoId: number) => {
    setView((v) => {
      if (v.kind === "wiki" && v.repoId === repoId) return { kind: "wiki", repoId: -1 };
      if (v.kind === "repoSettings" && v.repoId === repoId) return { kind: "repos" };
      return v;
    });
    void refreshRepos(false);
  }, [refreshRepos]);

  const deleteRepo = async (repo: Repo) => {
    if (repo.locked === 1) return;
    setDeleteBusy(true);
    try {
      await api(`/api/repos/${repo.id}`, { method: "DELETE" });
      toast.success(t("repos.deleted"), { description: repo.name });
      setDeletingRepo(null);
      closeDeletedRepo(repo.id);
    } catch (e) {
      toast.error(t("repos.lockFailed", { msg: (e as Error).message }));
    } finally {
      setDeleteBusy(false);
    }
  };

  useEffect(() => {
    let disposer: (() => void) | undefined;
    let cancelled = false;
    void openEvents((ev) => {
      if (cancelled) return;
      const evType = ev.type as string;
      // SSE 刷新只更新列表，不自动切换当前视图（否则删除当前库后会被另一个库抢占）
      if (evType === "repo:update" || evType === "job:update") void refreshRepos(false);
      if (evType === "job:update") {
        const detail = ev.detail as string | undefined;
        const status = ev.status as string;
        if (detail && ["waiting_quota", "model_expired", "error", "done"].includes(status)) {
          if (status === "done") toast.success(t("toast.wikiDone"), { description: detail });
          else if (status === "waiting_quota") toast.warning(t("toast.quotaPaused"), { description: detail, duration: 10000 });
          else toast.error(status === "model_expired" ? t("toast.modelExpired") : t("toast.jobFailed"), { description: detail, duration: 10000 });
        }
      }
      if (evType === "step:update" && ev.detail) {
        setEventLog((prev) => [
          ...prev.slice(-9),
          { time: new Date().toLocaleTimeString(), text: String(ev.detail).slice(0, 200) },
        ]);
      }
      if (evType === "model:update") {
        const note = ev.note as string | undefined;
        if (note) toast.info(t("toast.modelChanged"), { description: note });
      }
    }).then((close) => {
      if (cancelled) close();
      else disposer = close;
    });
    return () => {
      cancelled = true;
      disposer?.();
    };
  }, [refreshRepos, t]);

  // 快捷键：/ 检索、? 帮助（输入框内不拦截）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && ["INPUT", "TEXTAREA"].includes(el.tagName)) return;
      if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen(true);
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setView({ kind: "search" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const navBtn = (v: View, icon: React.ReactNode, label: string) => (
    <button
      className={
        "flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors cursor-pointer text-left " +
        (view.kind === v.kind
          ? "bg-primary/12 text-primary font-medium"
          : "text-muted-foreground hover:bg-accent hover:text-foreground")
      }
      onClick={() => setView(v)}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div className="flex h-screen overflow-hidden">
      {/* 侧边栏 */}
      <aside className="flex h-screen w-64 shrink-0 flex-col overflow-hidden border-r bg-sidebar text-sidebar-foreground">
        <div className="flex items-center gap-2.5 px-4 pt-5 pb-2 select-none">
          <div className="grid size-9 place-items-center rounded-lg border border-primary/30 bg-primary/12 overflow-hidden">
            <img src="/favicon.svg" alt="OpenWiki" className="size-9" />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-semibold leading-tight">OpenWiki</div>
            <div className="truncate text-[10px] text-muted-foreground" title={`${appVersion || "dev"} · built ${__BUILD_DATE__}`}>
              {appVersion ? `v${appVersion}` : "dev"} · {__BUILD_DATE__}
            </div>
          </div>
        </div>

        <div className="px-4 pt-4 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
          {t("sidebar.knowledgeBase")}
        </div>
        <div className="flex-1 min-h-[96px] overflow-y-auto px-3">
          {repos.length === 0 && (
            <div className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">
              {t("sidebar.noRepos")}
            </div>
          )}
          <div className="space-y-1">
            {repos.map((r) => (
              <div key={r.id} className="group flex items-center gap-0.5">
                <button
                  className={
                    "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 py-2 text-sm transition-colors cursor-pointer text-left " +
                    (view.kind === "wiki" && view.repoId === r.id
                      ? "bg-primary/12 text-primary"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground")
                  }
                  onClick={() => setView({ kind: "wiki", repoId: r.id })}
                >
                  <Library className="size-4 shrink-0 opacity-80" />
                  {r.locked === 1 && <Lock className="size-3 shrink-0 text-muted-foreground" />}
                  <span className="flex-1 truncate">{r.name}</span>
                  <RepoStatusBadge status={r.status} />
                </button>
                <button
                  aria-label={t("repos.delete")}
                  title={r.locked === 1 ? t("repos.deleteLocked") : t("repos.delete")}
                  disabled={r.locked === 1}
                  onClick={(e) => { e.stopPropagation(); setDeletingRepo(r); }}
                  className="mr-0.5 shrink-0 rounded-md p-1.5 text-muted-foreground/60 transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-muted-foreground/60"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="px-3">
          <Separator className="mb-2" />
          <div className="px-1 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">{t("sidebar.tools")}</div>
          <div className="space-y-1 pb-3">
            {navBtn({ kind: "search" }, <Search className="size-4" />, t("sidebar.search"))}
            {navBtn({ kind: "ask" }, <MessageSquare className="size-4" />, t("sidebar.ask"))}
            {navBtn({ kind: "models" }, <Cpu className="size-4" />, t("sidebar.models"))}
            {navBtn({ kind: "dashboard" }, <LayoutDashboard className="size-4" />, t("sidebar.dashboard"))}
            {navBtn({ kind: "repos" }, <Database className="size-4" />, t("sidebar.repos"))}
            {navBtn({ kind: "setup" }, <Wrench className="size-4" />, t("sidebar.setup"))}
            {navBtn({ kind: "licenses" }, <Scale className="size-4" />, t("sidebar.licenses"))}
            {navBtn({ kind: "bots" }, <Bot className="size-4" />, t("sidebar.bots"))}
          </div>
          <div className="pb-2">
            <Select value={currentLang()} onValueChange={(v) => setLang(v as Lang)}>
              <SelectTrigger className="h-9 w-full items-center gap-2 text-xs" aria-label={t("lang.label")}>
                <Globe className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LANGS.map((l) => (
                  <SelectItem key={l} value={l}>{l === "zh-CN" ? "简体中文" : "English"}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            variant="outline"
            className="w-full mb-2 justify-center"
            onClick={() => setThemeOpen(true)}
          >
            <Palette />{t("theme.title")}
          </Button>
          <Button
            variant="outline"
            className="w-full mb-2 justify-center"
            disabled={updateState.phase === "checking" || updateState.phase === "downloading"}
            onClick={() => void checkUpdate(false)}
          >
            {updateState.phase === "checking" ? <RefreshCw className="animate-spin" /> : <Download />}
            {updateState.phase === "checking" ? t("update.checking") : t("update.check")}
            {updateState.phase === "available" && (
              <span className="ml-1 inline-block size-2 rounded-full bg-chart-2" aria-hidden />
            )}
          </Button>
          <Button className="w-full mb-4" onClick={() => setAdding(true)}>
            <FolderPlus />{t("sidebar.addRepo")}
          </Button>
        </div>
      </aside>

      {/* 主区 */}
      <main className="h-screen flex-1 overflow-y-auto">
        {view.kind === "wiki" && <WikiView repoId={view.repoId} repos={repos} eventLog={eventLog} />}
        {view.kind === "search" && <SearchView repos={repos} onOpenRepo={(repoId) => setView({ kind: "wiki", repoId })} />}
        {view.kind === "ask" && <AskView repos={repos} />}
        {view.kind === "models" && <ModelsView />}
        {view.kind === "dashboard" && (
          <DashboardView
            repos={repos}
            onOpen={(repoId) => setView({ kind: "wiki", repoId })}
            onAdd={() => setAdding(true)}
            onBots={() => setView({ kind: "bots" })}
            onRepos={() => setView({ kind: "repos" })}
          />
        )}
        {view.kind === "repos" && (
          <ReposView
            repos={repos}
            onChanged={() => void refreshRepos()}
            onOpen={(repoId) => setView({ kind: "wiki", repoId })}
            onDeleted={closeDeletedRepo}
            onBots={(repoId) => setView({ kind: "repoSettings", repoId })}
          />
        )}
        {view.kind === "setup" && <SetupView />}
        {view.kind === "licenses" && <LicensesView />}
        {view.kind === "bots" && <BotsView repos={repos} />}
        {view.kind === "repoSettings" && (
          <WikiSettingsView
            repoId={view.repoId}
            repos={repos}
            onBack={() => setView({ kind: "repos" })}
            onChanged={() => void refreshRepos()}
          />
        )}
      </main>

      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("shortcuts.title")}</DialogTitle>
            <DialogDescription>{t("shortcuts.desc")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 text-sm">
            {[
              ["/", t("shortcuts.search")],
              ["?", t("shortcuts.help")],
              ["Ctrl / ⌘ + F", t("shortcuts.find")],
              ["← / →", t("shortcuts.prevNext")],
              ["Esc", t("shortcuts.close")],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between rounded-md border px-3 py-2">
                <kbd className="rounded bg-muted px-2 py-0.5 font-mono text-xs">{k}</kbd>
                <span className="text-muted-foreground">{v}</span>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {adding && (
        <AddRepoDialog
          open={adding}
          onClose={() => setAdding(false)}
          onCreated={(repoId) => {
            setAdding(false);
            void refreshRepos();
            setView({ kind: "wiki", repoId });
          }}
        />
      )}

      <Dialog open={deletingRepo !== null} onOpenChange={(v) => !v && setDeletingRepo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("repos.deleteTitle")}</DialogTitle>
            <DialogDescription>{t("repos.deleteDesc")}</DialogDescription>
          </DialogHeader>
          <div className="rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs">{deletingRepo?.name}</div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeletingRepo(null)}>{t("common.cancel")}</Button>
            <Button variant="destructive" disabled={deleteBusy} onClick={() => deletingRepo && void deleteRepo(deletingRepo)}>
              <Trash2 />{t("repos.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={themeOpen} onOpenChange={setThemeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Palette className="size-4" />{t("theme.title")}</DialogTitle>
            <DialogDescription>{t("theme.desc")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <div className="mb-2 text-xs font-medium text-muted-foreground">{t("theme.mode")}</div>
              <div className="grid grid-cols-3 gap-2">
                {(["dark", "light", "system"] as ThemeMode[]).map((m) => (
                  <Button
                    key={m}
                    variant={themeMode === m ? "default" : "outline"}
                    onClick={() => { setMode(m); setThemeMode(m); }}
                  >
                    {t(`theme.${m}`)}
                  </Button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-2 text-xs font-medium text-muted-foreground">{t("theme.accent")}</div>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(ACCENTS) as AccentKey[]).map((a) => (
                  <button
                    key={a}
                    type="button"
                    title={ACCENTS[a].label}
                    aria-label={ACCENTS[a].label}
                    onClick={() => { setAccent(a); setAccentState(a); }}
                    className={
                      "size-9 cursor-pointer rounded-full border-2 border-background shadow-sm transition-transform hover:scale-110"
                      + (accent === a ? " ring-2 ring-foreground ring-offset-2 ring-offset-background" : "")
                    }
                    style={{ background: ACCENTS[a].primary }}
                  />
                ))}
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">{t("theme.hint")}</p>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={updateState.phase !== "idle" && updateState.phase !== "checking"}
        onOpenChange={(v) => !v && setUpdateState({ phase: "idle" })}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Download className="size-4" />
              {updateState.phase === "available"
                ? t("update.availableTitle", { version: updateState.info.version })
                : updateState.phase === "downloading"
                  ? t("update.downloadingTitle")
                  : updateState.phase === "up-to-date"
                    ? t("update.upToDate")
                    : t("update.checkFailed")}
            </DialogTitle>
            <DialogDescription>
              {updateState.phase === "available"
                ? t("update.availableDesc", { current: updateState.info.currentVersion })
                : updateState.phase === "downloading"
                  ? t("update.willRestart")
                  : updateState.phase === "up-to-date"
                    ? t("update.upToDateHint")
                    : updateState.message || t("update.checkFailed")}
            </DialogDescription>
          </DialogHeader>
          {updateState.phase === "downloading" && (
            <div className="space-y-2">
              <Progress
                value={updateState.progress.total
                  ? Math.min(100, Math.round(updateState.progress.downloaded / updateState.progress.total * 100))
                  : 0}
              />
              <p className="text-xs text-muted-foreground font-mono">
                {fmtBytes(updateState.progress.downloaded)}
                {updateState.progress.total ? ` / ${fmtBytes(updateState.progress.total)}` : ""}
              </p>
            </div>
          )}
          <DialogFooter>
            {updateState.phase === "available" && (
              <>
                <Button variant="ghost" onClick={() => setUpdateState({ phase: "idle" })}>{t("common.close")}</Button>
                <Button onClick={() => void installUpdate()}>{t("update.downloadInstall")}</Button>
              </>
            )}
            {updateState.phase !== "available" && (
              <Button onClick={() => setUpdateState({ phase: "idle" })}>{t("common.close")}</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
