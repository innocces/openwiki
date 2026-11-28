// 模型管理：免费模型清单 + 透明评分 + 巡检（简报第 9 条）。
import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api, type ModelInfo } from "../api.ts";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";

interface Scored { id: string; ctx?: number; score: number; reasons: string[] }

export function ModelsView() {
  const { t } = useTranslation();
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [recommended, setRecommended] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const d = await api<{ models: ModelInfo[]; recommended: string | null }>("/api/models");
      setModels(d.models);
      setRecommended(d.recommended);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const scored = useMemo(() => score(models, t), [models, t]);

  return (
    <div className="mx-auto max-w-4xl px-10 py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("models.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("models.subtitle")}</p>
      </div>

      <div className="mb-5 flex items-center gap-4 rounded-xl border bg-card px-5 py-4">
        <div className="flex-1">
          <div className="flex items-center gap-2 text-sm font-medium">
            {t("models.currentRec")}
            {recommended && (
              <Badge variant="success" className="gap-1 font-mono"><Sparkles className="size-3" />{recommended}</Badge>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t("models.recBasis")}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          <RefreshCw className={loading ? "animate-spin" : ""} />{t("models.inspectNow")}
        </Button>
      </div>

      {error && <p className="text-sm text-destructive">{t("models.inspectFailed", { msg: error })}</p>}

      <div className="overflow-hidden rounded-xl border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">{t("models.colModel")}</th>
              <th className="px-4 py-2.5 font-medium">{t("models.colCtx")}</th>
              <th className="px-4 py-2.5 font-medium">{t("models.colScore")}</th>
              <th className="px-4 py-2.5 font-medium">{t("models.colReasons")}</th>
            </tr>
          </thead>
          <tbody>
            {scored.map((s) => (
              <tr key={s.id} className={s.id === recommended ? "bg-primary/5" : "border-t border-border/60"}>
                <td className="px-4 py-2.5">
                  <span className="font-mono text-xs">{s.id}</span>
                  {s.id === recommended && <Badge variant="success" className="ml-2 gap-1"><Sparkles className="size-3" />{t("models.recBadge")}</Badge>}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">{s.ctx ? `${Math.round(s.ctx / 1000)}k` : "—"}</td>
                <td className="px-4 py-2.5 font-mono text-xs">{s.score}</td>
                <td className="px-4 py-2.5 text-xs text-muted-foreground">{s.reasons.join("；") || "基础分"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function score(models: ModelInfo[], reasons: (k: string, o?: Record<string, unknown>) => string): Scored[] {
  return models.map((m) => {
    let s = 0;
    const list: string[] = [];
    if (m.contextLength) {
      const c = Math.min(40, Math.round((m.contextLength / 200_000) * 40));
      s += c; list.push(reasons("models.reasons.ctx", { tokens: m.contextLength, score: c }));
    }
    if (/v\d|super|pro|big/i.test(m.id)) { s += 15; list.push(reasons("models.reasons.flagship")); }
    if (/flash|lightning|fast/i.test(m.id)) { s += 10; list.push(reasons("models.reasons.throughput")); }
    if (/alpha|preview|beta/i.test(m.id)) { s -= 10; list.push(reasons("models.reasons.trial")); }
    return { id: m.id, ctx: m.contextLength, score: s, reasons: list };
  }).sort((a, b) => b.score - a.score);
}
