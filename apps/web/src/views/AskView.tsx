// 知识库问答：基于已生成 wiki 的检索上下文，由免费模型回答。
import { useEffect, useRef, useState } from "react";
import { MessageSquare, Send, Sparkles, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api, type Repo } from "../api.ts";
import { Markdown } from "../components/Markdown.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "../components/ui/select.tsx";

interface Message { role: "user" | "assistant"; text: string; sources?: string[] }

const historyKey = (repoId: number) => `openwiki-ask-${repoId}`;

export function AskView({ repos }: { repos: Repo[] }) {
  const { t, i18n } = useTranslation();
  const [repoId, setRepoId] = useState<number>(repos[0]?.id ?? -1);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (repoId < 0 && repos.length > 0) setRepoId(repos[0].id);
  }, [repos, repoId]);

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

  const ask = async (q: string) => {
    if (!q.trim() || repoId < 0 || busy) return;
    setMessages((prev) => [...prev, { role: "user", text: q }]);
    setQuestion("");
    setBusy(true);
    setError(null);
    try {
      const d = await api<{ answer: string; sources: string[] }>("/api/qa", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repoId, question: q, lang: i18n.language.toLowerCase().startsWith("zh") ? "zh" : "en" }),
      });
      setMessages((prev) => [...prev, { role: "assistant", text: d.answer, sources: d.sources }]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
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
          <Button variant="outline" size="sm" onClick={() => {
            setMessages([]);
            if (repoId > 0) localStorage.removeItem(historyKey(repoId));
          }}>
            <Trash2 />{t("ask.clear")}
          </Button>
        )}
      </div>

      <div className="mb-4 flex items-center gap-3">
        <Select value={String(repoId)} onValueChange={(v) => { setRepoId(Number(v)); setMessages([]); }}>
          <SelectTrigger className="w-64 shrink-0">
            <SelectValue placeholder={repos.length ? t("ask.pickRepo") : t("ask.noRepo")} />
          </SelectTrigger>
          <SelectContent>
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
              {[t("ask.sample1"), t("ask.sample2"), t("ask.sample3")].map((q) => (
                <button
                  key={q}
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
              {m.role === "assistant" && m.sources && m.sources.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1 border-t pt-2">
                  <span className="text-[11px] text-muted-foreground">{t("ask.sources")}</span>
                  {m.sources.slice(0, 6).map((s) => (
                    <Badge key={s} variant="outline" className="font-mono text-[10px]">{s}</Badge>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && <p className="text-center text-xs text-muted-foreground">{t("ask.thinking")}</p>}
        {error && <p className="text-center text-xs text-destructive">{t("ask.failed", { msg: error })}</p>}
      </div>

      <div className="mt-4 flex gap-2">
        <Input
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
