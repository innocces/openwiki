// 检索视图：本地全文检索（FTS），可选语义混合。
import { useEffect, useState } from "react";
import { SearchIcon, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api, type Repo } from "../api.ts";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "../components/ui/select.tsx";

interface Hit { path: string; content: string; score: number; repoId?: number; repoName?: string }

/** 把查询词在文本中高亮显示（大小写不敏感，多词）。 */
function Highlight({ text, query }: { text: string; query: string }) {
  const terms = query.trim().split(/\s+/).filter(Boolean)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) return <>{text}</>;
  const re = new RegExp(`(${terms.join("|")})`, "gi");
  return (
    <>
      {text.split(re).map((part, i) =>
        terms.some((t) => new RegExp(`^${t}$`, "i").test(part))
          ? <mark key={i} className="rounded-sm bg-primary/25 px-0.5 text-foreground">{part}</mark>
          : part,
      )}
    </>
  );
}

export function SearchView({ repos, onOpenRepo }: { repos: Repo[]; onOpenRepo?: (repoId: number) => void }) {
  const { t } = useTranslation();
  const [repoId, setRepoId] = useState<number>(repos[0]?.id ?? -1);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (repoId < 0 && repos.length > 0) setRepoId(repos[0].id);
  }, [repos, repoId]);

  const search = async () => {
    if (!q.trim() || repoId < 0) return;
    setBusy(true);
    setError(null);
    try {
      const d = repoId === 0
        ? await api<{ hits: Hit[] }>(`/api/search/all?q=${encodeURIComponent(q)}`)
        : await api<{ hits: Hit[] }>(`/api/search?repoId=${repoId}&q=${encodeURIComponent(q)}`);
      setHits(d.hits);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-10 py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("search.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("search.subtitle")}</p>
      </div>

      <div className="flex gap-2">
        <Select value={String(repoId)} onValueChange={(v) => setRepoId(Number(v))}>
          <SelectTrigger className="w-52 shrink-0">
            <SelectValue placeholder={repos.length ? t("search.pickRepo") : t("search.noRepo")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="0">{t("search.allRepos")}</SelectItem>
            {repos.map((r) => (
              <SelectItem key={r.id} value={String(r.id)}>{r.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative flex-1">
          <SearchIcon className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder={t("search.placeholder")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void search()}
          />
        </div>
        <Button onClick={() => void search()} disabled={busy || repoId < 0}>
          {busy ? t("search.searching") : t("search.search")}
        </Button>
      </div>

      {error && <p className="mt-4 text-sm text-destructive">{error}</p>}

      {hits !== null && hits.length === 0 && (
        <div className="mt-10 flex flex-col items-center gap-2 rounded-xl border border-dashed py-12 text-center text-muted-foreground">
          <XCircle className="size-6" />
          <p className="text-sm">{t("search.noResults")}</p>
        </div>
      )}

      {hits && hits.length > 0 && (
        <div className="mt-6 space-y-3">
          {hits.map((h, i) => (
            <div key={i} className="rounded-xl border bg-card transition-colors hover:border-ring/50">
              <div className="flex items-center gap-2 border-b px-4 py-2">
                {h.repoName && h.repoId !== undefined && (
                  <button
                    type="button"
                    title={t("search.openRepo")}
                    onClick={() => onOpenRepo?.(h.repoId!)}
                    className="shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Badge variant="secondary" className="cursor-pointer text-[10px] transition-colors hover:bg-primary/20">
                      {h.repoName}
                    </Badge>
                  </button>
                )}
                <code className="truncate font-mono text-xs text-primary"><Highlight text={h.path} query={q} /></code>
                <Badge variant="outline" className="ml-auto shrink-0 font-mono">{h.score.toFixed(2)}</Badge>
              </div>
              <pre className="overflow-x-auto px-4 py-3 font-mono text-xs leading-relaxed text-muted-foreground whitespace-pre-wrap">
                <Highlight text={h.content.slice(0, 400)} query={q} />
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
