// 知识库管理：列出全部知识库，支持锁定/解锁与删除。
import { useState } from "react";
import { BookOpenText, Bot, Database, Lock, LockOpen, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { api, type Repo } from "../api.ts";
import { RepoStatusBadge } from "../App.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { cn } from "../lib/utils.ts";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "../components/ui/dialog.tsx";

export function ReposView({ repos, onChanged, onOpen, onDeleted, onBots }: {
  repos: Repo[];
  onChanged: () => void;
  onOpen: (repoId: number) => void;
  onDeleted: (repoId: number) => void;
  onBots: (repoId: number) => void;
}) {
  const { t } = useTranslation();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<Repo | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  const exportDb = async () => {
    setExporting(true);
    try {
      const d = await api<{ path: string; filename: string; bytes: number }>("/api/export-db");
      const isDesktop = location.protocol.startsWith("tauri") || location.protocol === "asset:";
      if (isDesktop) {
        const dest = await saveDialog({ defaultPath: d.filename, filters: [{ name: "SQLite", extensions: ["db"] }] });
        if (!dest) return;
        await invoke("ow_copy_file", { from: d.path, to: dest });
      } else {
        // 浏览器开发模式：直接用同名导出文件触发下载
        const a = document.createElement("a");
        a.href = `/api/export-db?raw=1`;
        a.download = d.filename;
        a.click();
      }
      toast.success(t("repos.exported"), { description: d.filename });
    } catch (e) {
      toast.error(t("repos.exportFailed", { msg: (e as Error).message }));
    } finally {
      setExporting(false);
    }
  };

  const toggleAutoSync = async (repo: Repo) => {
    setBusyId(repo.id);
    try {
      await api(`/api/repos/${repo.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ autoSync: !repo.auto_sync }),
      });
      toast.success(repo.auto_sync ? t("repos.autoSyncOff") : t("repos.autoSyncOn"));
      onChanged();
    } catch (e) {
      toast.error(t("repos.lockFailed", { msg: (e as Error).message }));
    } finally { setBusyId(null); }
  };

  const toggleLock = async (repo: Repo) => {
    setBusyId(repo.id);
    try {
      await api(`/api/repos/${repo.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ locked: !repo.locked }),
      });
      toast.success(repo.locked ? t("repos.unlock") : t("repos.lock"), { description: repo.name });
      onChanged();
    } catch (e) {
      toast.error(t("repos.lockFailed", { msg: (e as Error).message }));
    } finally {
      setBusyId(null);
    }
  };

  const doDelete = async () => {
    if (!deleting) return;
    setDeletingBusy(true);
    try {
      await api(`/api/repos/${deleting.id}`, { method: "DELETE" });
      toast.success(t("repos.deleted"), { description: deleting.name });
      setDeleting(null);
      onDeleted(deleting.id);
    } catch (e) {
      toast.error(t("repos.lockFailed", { msg: (e as Error).message }));
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-10 py-8">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("repos.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("repos.subtitle")}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void exportDb()} disabled={exporting} className="shrink-0">
          <Database className="size-3.5" />{exporting ? t("repos.exporting") : t("repos.exportDb")}
        </Button>
      </div>

      {repos.length === 0 ? (
        <div className="mt-10 flex flex-col items-center gap-2 rounded-xl border border-dashed py-12 text-center text-muted-foreground">
          <BookOpenText className="size-7" />
          <p className="text-sm">{t("repos.empty")}</p>
        </div>
      ) : (
        <div className="mt-6 overflow-hidden rounded-xl border">
          <table className="w-full table-fixed text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="w-[30%] px-3 py-2.5 text-left font-medium">{t("repos.name")}</th>
                <th className="w-[12%] px-3 py-2.5 text-left font-medium">{t("repos.status")}</th>
                <th className="w-[20%] px-3 py-2.5 text-left font-medium">{t("repos.source")}</th>
                <th className="w-[16%] whitespace-nowrap px-3 py-2.5 text-left font-medium">{t("repos.created")}</th>
                <th className="w-[22%] px-3 py-2.5 text-right font-medium">{t("repos.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {repos.map((r) => (
                <tr key={r.id} className="border-t transition-colors hover:bg-muted/30">
                  <td className="min-w-0 px-3 py-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <button
                        className="block max-w-full truncate font-medium cursor-pointer hover:text-primary"
                        onClick={() => onOpen(r.id)}
                      >
                        {r.name}
                      </button>
                      {r.locked === 1 && <Badge variant="warning" className="gap-1"><Lock className="size-3" />{t("repos.lockedBadge")}</Badge>}
                      {r.auto_sync === 1 && <Badge variant="outline" className="gap-1 text-primary"><RefreshCw className="size-3" />{t("repos.autoSync")}</Badge>}
                      {r.git_head && <span className="font-mono text-[10px] text-muted-foreground">{r.git_head.slice(0, 8)}</span>}
                    </div>
                  </td>
                  <td className="px-4 py-3"><RepoStatusBadge status={r.status} /></td>
                  <td className="max-w-[240px] px-4 py-3 font-mono text-xs text-muted-foreground">
                    <span className="block truncate" title={r.source_type === "local" ? (r.local_path ?? "") : (r.source_url ?? "")}>
                      {r.source_type === "local" ? (r.local_path ?? "—") : (r.source_url ?? "—")}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">{r.created_at}</td>
                  <td className="px-3 py-3">
                    <div className="flex flex-nowrap items-center justify-end gap-1">
                      <Button variant="outline" size="icon-sm" title={t("repos.bots")} aria-label={t("repos.bots")} onClick={() => onBots(r.id)}>
                        <Bot className="size-3.5" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        title={r.auto_sync === 1 ? t("repos.autoSyncOff") : t("repos.autoSyncOn")}
                        aria-label={r.auto_sync === 1 ? t("repos.autoSyncOff") : t("repos.autoSyncOn")}
                        disabled={busyId === r.id}
                        onClick={() => void toggleAutoSync(r)}
                      >
                        <RefreshCw className={cn("size-3.5", r.auto_sync === 1 && "text-primary")} />
                      </Button>
                      <Button variant="outline" size="icon-sm" title={t("repos.open")} aria-label={t("repos.open")} onClick={() => onOpen(r.id)}>
                        <BookOpenText className="size-3.5" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        title={r.locked === 1 ? t("repos.unlock") : t("repos.lock")}
                        aria-label={r.locked === 1 ? t("repos.unlock") : t("repos.lock")}
                        disabled={busyId === r.id}
                        onClick={() => void toggleLock(r)}
                      >
                        {r.locked === 1 ? <LockOpen className="size-3.5" /> : <Lock className="size-3.5" />}
                      </Button>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        disabled={r.locked === 1}
                        title={r.locked === 1 ? t("repos.deleteLocked") : t("repos.delete")}
                        aria-label={r.locked === 1 ? t("repos.deleteLocked") : t("repos.delete")}
                        className="text-destructive hover:text-destructive"
                        onClick={() => setDeleting(r)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={deleting !== null} onOpenChange={(v) => !v && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("repos.deleteTitle")}</DialogTitle>
            <DialogDescription>{t("repos.deleteDesc")}</DialogDescription>
          </DialogHeader>
          <div className="rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs">{deleting?.name}</div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(null)}>{t("common.cancel")}</Button>
            <Button variant="destructive" disabled={deletingBusy} onClick={() => void doDelete()}>
              <Trash2 />{t("repos.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
