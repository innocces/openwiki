// 演示模式：把 wiki 页面自动转成幻灯片，方向键翻页。
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Presentation } from "lucide-react";
import { api } from "../api.ts";
import { Button } from "./ui/button.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog.tsx";

interface Slide { title: string; bullets: string[] }

export function SlidesDialog({ open, onOpenChange, repoId, lang }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  repoId: number;
  lang: string;
}) {
  const [slides, setSlides] = useState<Slide[]>([]);
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    if (!open || repoId < 0) return;
    void api<{ slides: Slide[] }>(`/api/repos/${repoId}/slides?lang=${lang}`)
      .then((d) => { setSlides(d.slides ?? []); setIdx(0); })
      .catch(() => setSlides([]));
  }, [open, repoId, lang]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); setIdx((i) => Math.min(slides.length - 1, i + 1)); }
      if (e.key === "ArrowLeft") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, slides.length]);

  const s = slides[idx];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[86vh] max-w-[94vw] flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Presentation className="size-4" />演示模式</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto px-8 py-4">
          {!s ? <p className="text-center text-muted-foreground">正在生成演示大纲…</p> : (
            <>
              <p className="mb-2 text-xs uppercase tracking-widest text-primary">OpenWiki · 知识库演示</p>
              <h2 className="text-3xl font-semibold leading-tight">{s.title}</h2>
              <ul className="mt-8 space-y-4">
                {s.bullets.map((b, i) => (
                  <li key={i} className="flex gap-3 text-base leading-relaxed text-foreground/85">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">{i + 1}</span>
                    <span className="line-clamp-3">{b}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="flex items-center justify-between border-t pt-3 text-sm text-muted-foreground">
          <span>{slides.length ? `${idx + 1} / ${slides.length}` : "0 / 0"}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setIdx((i) => Math.max(0, i - 1))}><ChevronLeft />上一页</Button>
            <Button variant="outline" size="sm" onClick={() => setIdx((i) => Math.min(slides.length - 1, i + 1))}><ChevronRight />下一页</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
