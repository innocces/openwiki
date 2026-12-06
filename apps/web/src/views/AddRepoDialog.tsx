// 引入仓库：本地目录 / 远程 URL + 模型选择（免费模型 + 推荐 + 隐私提示）。
import { useEffect, useState } from "react";
import { FolderOpen, Globe, ShieldAlert, Sparkles } from "lucide-react";
import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { api, type ModelInfo } from "../api.ts";
import { isDesktop } from "../env.ts";
import { Button } from "../components/ui/button.tsx";
import { Checkbox, Label } from "../components/ui/misc.tsx";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "../components/ui/dialog.tsx";
import { Input } from "../components/ui/input.tsx";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "../components/ui/select.tsx";
import { cn } from "../lib/utils.ts";

export function AddRepoDialog({ open, onClose, onCreated }: {
  open: boolean;
  onClose: () => void;
  onCreated: (repoId: number) => void;
}) {
  const { t } = useTranslation();
  const [sourceType, setSourceType] = useState<"local" | "remote">("local");
  const [name, setName] = useState("");
  const [localPath, setLocalPath] = useState("");
  const [picking, setPicking] = useState(false);
  const [remoteUrl, setRemoteUrl] = useState("");
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [recommended, setRecommended] = useState<string | null>(null);
  const [model, setModel] = useState<string>("");
  // 默认尊重用户手动选的模型；只有显式勾选才允许巡检自动替换为推荐模型
  const [alwaysRec, setAlwaysRec] = useState(false);
  const [enhance, setEnhance] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    api<{ models: ModelInfo[]; recommended: string | null }>("/api/models")
      .then((d) => {
        setModels(d.models);
        setRecommended(d.recommended);
        setModel(d.recommended ?? d.models[0]?.id ?? "");
      })
      .catch((e) => setError((e as Error).message));
  }, [open]);

  // 桌面端走原生文件夹选择器（返回绝对路径）；浏览器/开发模式保留手填输入框
  const pickFolder = async () => {
    setPicking(true);
    setError(null);
    try {
      const selected = await openFolderDialog({
        directory: true,
        multiple: false,
        title: t("dialog.pickFolder"),
      });
      if (typeof selected === "string") {
        setLocalPath(selected);
        if (!name.trim()) setName(selected.split(/[\\/]/).filter(Boolean).pop() ?? "");
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPicking(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const derivedName = name ||
        (sourceType === "remote"
          ? remoteUrl.split("/").pop()?.replace(/\.git$/, "")
          : localPath.split("/").filter(Boolean).pop());
      const r = await api<{ repoId: number }>("/api/repos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: derivedName,
          sourceType,
          localPath: sourceType === "local" ? localPath : undefined,
          remoteUrl: sourceType === "remote" ? remoteUrl : undefined,
          model,
          alwaysRecommended: alwaysRec,
          enhanceExisting: enhance,
        }),
      });
      toast.success(t("toast.startedGen"), { description: `${derivedName} · ${model}` });
      onCreated(r.repoId);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const canSubmit = !busy && (sourceType === "local" ? localPath.trim() : remoteUrl.trim()) && model;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("dialog.addRepoTitle")}</DialogTitle>
          <DialogDescription>{t("dialog.addRepoDesc")}</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2">
          <Button variant={sourceType === "local" ? "secondary" : "outline"} className="justify-start" onClick={() => setSourceType("local")}>
            <FolderOpen />{t("dialog.local")}
          </Button>
          <Button variant={sourceType === "remote" ? "secondary" : "outline"} className="justify-start" onClick={() => setSourceType("remote")}>
            <Globe />{t("dialog.remote")}
          </Button>
        </div>

        {sourceType === "local" ? (
          <div className="space-y-2">
            <Label htmlFor="repo-path">{t("dialog.localPath")}</Label>
            {isDesktop() ? (
              <div className="flex gap-2">
                <Button type="button" variant="outline" className="shrink-0 justify-center" disabled={picking} onClick={() => void pickFolder()}>
                  <FolderOpen />{picking ? t("dialog.picking") : t("dialog.pickFolder")}
                </Button>
                <Input
                  id="repo-path"
                  readOnly
                  className="min-w-0 flex-1 font-mono text-xs"
                  placeholder={t("dialog.pickFolderPlaceholder")}
                  value={localPath}
                  onClick={() => void pickFolder()}
                />
              </div>
            ) : (
              <Input id="repo-path" className="font-mono text-xs" placeholder="/Users/you/projects/my-repo" value={localPath} onChange={(e) => setLocalPath(e.target.value)} />
            )}
            <p className="text-xs text-muted-foreground">{t("dialog.localPathHint")}</p>
          </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="repo-url">{t("dialog.remoteUrl")}</Label>
            <Input id="repo-url" className="font-mono text-xs" placeholder="https://github.com/user/repo.git" value={remoteUrl} onChange={(e) => setRemoteUrl(e.target.value)} />
            <p className="text-xs text-muted-foreground">{t("dialog.remoteUrlHint")}</p>
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="repo-name">{t("dialog.name")}</Label>
          <Input id="repo-name" placeholder={t("dialog.namePlaceholder")} value={name} onChange={(e) => setName(e.target.value)} />
        </div>

        <div className="space-y-2">
          <Label>{t("dialog.model")}</Label>
          <Select value={model} onValueChange={(v) => { setModel(v); setAlwaysRec(false); }}>
            <SelectTrigger>
              <SelectValue placeholder={models.length ? t("dialog.chooseModel") : t("dialog.loadingModels")} />
            </SelectTrigger>
            <SelectContent>
              {models.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  <span className="font-mono text-xs">{m.id}</span>
                  {m.id === recommended && <span className="ml-2 inline-flex items-center gap-1 text-primary"><Sparkles className="size-3" />{t("dialog.recommended")}</span>}
                  {m.contextLength ? <span className="ml-auto text-xs text-muted-foreground">{Math.round(m.contextLength / 1000)}k ctx</span> : null}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {recommended && (
            <p className="text-xs text-muted-foreground">{t("dialog.recHint", { model: recommended })}</p>
          )}
        </div>

        <label className="flex cursor-pointer items-start gap-2.5 text-sm">
          <Checkbox checked={enhance} onCheckedChange={(v) => setEnhance(v === true)} className="mt-0.5" />
          <span className="text-muted-foreground">
            {t("dialog.enhanceExisting")}<span className="text-xs">{t("dialog.enhanceExistingHint")}</span>
          </span>
        </label>

        <label className="flex cursor-pointer items-start gap-2.5 text-sm">
          <Checkbox checked={alwaysRec} onCheckedChange={(v) => setAlwaysRec(v === true)} className="mt-0.5" />
          <span className="text-muted-foreground">
            {t("dialog.alwaysRec")}<span className="text-xs">{t("dialog.alwaysRecHint")}</span>
          </span>
        </label>

        <PrivacyNotice model={model} />

        {error && (
          <p className="flex items-center gap-1.5 text-sm text-destructive">
            <ShieldAlert className="size-4" />{error}
          </p>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={!canSubmit} onClick={() => void submit()}>
            {busy ? t("dialog.starting") : t("dialog.start")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PrivacyNotice({ model }: { model: string }) {
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!model) { setNotice(null); return; }
    api<{ privacyNotices: Record<string, string> }>("/api/licenses")
      .then((d) => setNotice(d.privacyNotices[model.split("/").pop() ?? model] ?? null))
      .catch(() => setNotice(null));
  }, [model]);

  if (!notice) return null;
  return (
    <div className={cn("flex items-start gap-2 rounded-lg border border-chart-2/40 bg-chart-2/10 px-3 py-2.5 text-xs text-muted-foreground")}>
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-chart-2" />
      <span><span className="font-medium text-foreground">{t("dialog.privacyLabel")}</span> · {notice}</span>
    </div>
  );
}
