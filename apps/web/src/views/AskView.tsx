// 知识库问答：基于已生成 wiki 的检索上下文，由免费模型回答。
import { useEffect, useRef, useState } from "react";
import { Brain, Copy, Download, FileText, LoaderCircle, MessageSquare, Search, Send, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { api, apiStream, type Repo } from "../api.ts";
import { Markdown } from "../components/Markdown.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "../components/ui/select.tsx";

interface Message { role: "user" | "assistant"; text: string; sources?: string[]; deep?: boolean }
interface Hit { path: string; score: number; preview: string; repoName?: string }

const historyKey = (repoId: number) => `openwiki-ask-${repoId}`;

export function AskView({ repos }: { repos: Repo[] }) {
  const { t, i18n } = useTranslation();
  const [repoId, setRepoId] = useState<number>(repos[0]?.id ?? -1);
  const [question, setQuestion] = useState("");
  const [deep, setDeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [hits, setHits] = useState<Hit[]>([]);
  const [thoughts, setThoughts] = useState<string[]>([]);
  const [samples, setSamples] = useState<string[]>([]);
  const startedAt = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (repoId < 0 && repos.length > 0) setRepoId(repos[0].id);
  }, [repos, repoId]);

  // 根据该知识库的实际页面动态生成示例问题
  useEffect(() => {
    if (repoId < 0) { setSamples([]); return; }
    if (repoId === 0) {
      setSamples([t("ask.sample1"), t("ask.sample2"), t("ask.sample3")]);
      return;
    }
    void api<{ pages: { title: string; title_en?: string | null; status: string }[] }>(
      `/api/repos/${repoId}`,
    ).then((d) => {
      const isZh = i18n.language.toLowerCase().startsWith("zh");
      const titles = [...new Set(d.pages.filter((p) => p.status === "done")
        .map((p) => (isZh ? p.title : (p.title_en || p.title))))].slice(0, 3);
      setSamples(titles.length
        ? titles.map((title) => t("ask.sampleAbout", { title }))
        : [t("ask.sample1"), t("ask.sample2"), t("ask.sample3")]);
    }).catch(() => setSamples([]));
  }, [repoId, i18n.language, t]);

  // 每个知识库独立保存最近的问答历史
  useEffect(() => {
    if (repoId < 0) return;
    try {
      const saved = localStorage.getItem(historyKey(repoId));
      setMessages(saved ? JSON.parse(saved) as Message[] : []);
    } catch { setMessages([]); }
  }, [repoId]);

  useEffect(() => {
    if (repoId < 0) return;
    localStorage.setItem(historyKey(repoId), JSON.stringify(messages.slice(-30)));
  }, [messages, repoId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - startedAt.current) / 1000)), 500);
    return () => clearInterval(timer);
  }, [busy]);

  const ask = async (q: string) => {
    if (!q.trim() || repoId < 0 || busy) return;
    setMessages((prev) => [...prev, { role: "user", text: q }]);
    setQuestion("");
    setBusy(true);
    setError(null);
    setStage(t("ask.preparing"));
    setHits([]);
    setThoughts([]);
    setElapsed(0);
    startedAt.current = Date.now();
    try {
      await apiStream("/api/qa/stream", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repoId, question: q, deep, lang: i18n.language.toLowerCase().startsWith("zh") ? "zh" : "en" }),
      }, (ev) => {
        switch (ev.type) {
          case "stage": setStage(String(ev.text ?? "")); break;
          case "hits": setHits((ev.hits ?? []) as Hit[]); break;
          case "thought": setThoughts((prev) => [...prev, String(ev.text ?? "")].slice(-4)); break;
          case "answer":
            setMessages((prev) => [...prev, { role: "assistant", text: String(ev.answer ?? ""), sources: (ev.sources ?? []) as string[], deep }]);
            break;
          case "error": setError(String(ev.text ?? "")); break;
        }
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setStage(null);
    }
  };

  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col px-10 py-8">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <MessageSquare className="size-5" />{t("ask.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("ask.subtitle")}</p>
        </div>
        {messages.length > 0 && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => {
              const md = messages.map((m) => `## ${m.role === "user" ? t("ask.you") : t("ask.assistant")}\n\n${m.text}`).join("\n\n---\n\n");
              const url = URL.createObjectURL(new Blob([md], { type: "text/markdown;charset=utf-8" }));
              const a = document.createElement("a");
              a.href = url; a.download = `openwiki-ask-${repoId === 0 ? "all" : repoId}.md`; a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}>
              <Download className="size-3.5" />{t("ask.export")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => {
              setMessages([]);
              if (repoId >= 0) localStorage.removeItem(historyKey(repoId));
            }}>
              <Trash2 />{t("ask.clear")}
            </Button>
          </div>
        )}
      </div>

      <div className="mb-4 flex items-center gap-3">
        <Select value={String(repoId)} onValueChange={(v) => { setRepoId(Number(v)); setMessages([]); }}>
          <SelectTrigger className="w-64 shrink-0">
            <SelectValue placeholder={repos.length ? t("ask.pickRepo") : t("ask.noRepo")} />
          </SelectTrigger>
          <SelectContent>
            {repos.length > 1 && <SelectItem value="0">{t("search.allRepos")}</SelectItem>}
            {repos.map((r) => (
              <SelectItem key={r.id} value={String(r.id)}>{r.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">{t("ask.modelHint")}</span>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto rounded-xl border bg-card p-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-muted-foreground">
            <Sparkles className="size-8 opacity-60" />
            <p className="text-sm">{t("ask.empty")}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {(samples.length ? samples : [t("ask.sample1"), t("ask.sample2"), t("ask.sample3")]).map((q, i) => (
                <button
                  key={`${i}-${q}`}
                  type="button"
                  className="cursor-pointer rounded-full border px-3 py-1 text-xs hover:bg-accent"
                  onClick={() => void ask(q)}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div className={
              m.role === "user"
                ? "max-w-[80%] rounded-xl bg-primary px-3 py-2 text-sm text-primary-foreground"
                : "max-w-[90%] rounded-xl border bg-muted/40 px-3 py-2 text-sm"
            }>
              {m.role === "user" ? m.text : <div className="wiki-prose text-sm"><Markdown text={m.text} /></div>}
              {m.role === "assistant" && (
                <div className="mt-2 flex flex-wrap items-center gap-1 border-t pt-2">
                  {m.deep && <Badge variant="outline" className="text-[10px]">{t("ask.deep")}</Badge>}
                  <Button variant="ghost" size="sm" className="h-6 px-2 text-[11px]"
                    onClick={() => void navigator.clipboard.writeText(m.text).then(() => toast.success(t("ask.copied")))}>
                    <Copy className="size-3" />{t("ask.copy")}
                  </Button>
                  {(m.sources ?? []).length > 0 && (
                    <>
                      <span className="text-[11px] text-muted-foreground">{t("ask.sources")}</span>
                      {m.sources!.slice(0, 6).map((s) => (
                        <Badge key={s} variant="outline" className="font-mono text-[10px]">{s}</Badge>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && (
          <div className="rounded-xl border bg-muted/30 p-3 text-xs">
            <div className="flex items-center gap-2 font-medium text-primary">
              <LoaderCircle className="size-3.5 animate-spin" />
              {stage ?? t("ask.thinking")}
              <span className="ml-auto font-mono text-muted-foreground">{elapsed}s</span>
            </div>
            <div className="mt-2 space-y-1 text-muted-foreground">
              <div className="flex items-center gap-2"><Search className="size-3.5" />{hits.length ? `${hits.length} ${t("ask.hitsFound")}` : t("ask.retrieving")}</div>
              {hits.slice(0, 4).map((h) => (
                <div key={h.path} className="flex items-start gap-2 pl-5">
                  <FileText className="mt-0.5 size-3 shrink-0" />
                  <span className="min-w-0">
                    {h.repoName && <Badge variant="secondary" className="mr-1 text-[10px]">{h.repoName}</Badge>}
                    <code className="text-primary">{h.path}</code> <span className="opacity-70">{h.preview.slice(0, 90)}…</span>
                  </span>
                </div>
              ))}
              {thoughts.length > 0 && (
                <div className="flex items-start gap-2 pt-1"><Brain className="mt-0.5 size-3.5" />
                  <span className="min-w-0">{thoughts[thoughts.length - 1]}</span>
                </div>
              )}
            </div>
          </div>
        )}
        {error && <p className="text-center text-xs text-destructive">{t("ask.failed", { msg: error })}</p>}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant={deep ? "default" : "outline"} size="sm" onClick={() => setDeep(!deep)} title={t("ask.deepHint")}>
          <Sparkles className="size-3.5" />{t("ask.deep")}
        </Button>
        <Input className="min-w-[240px] flex-1"
          value={question}
          placeholder={t("ask.placeholder")}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && void ask(question)}
          disabled={busy || repoId < 0}
        />
        <Button onClick={() => void ask(question)} disabled={busy || !question.trim() || repoId < 0}>
          <Send />{busy ? t("ask.thinking") : t("ask.send")}
        </Button>
      </div>
    </div>
  );
}
