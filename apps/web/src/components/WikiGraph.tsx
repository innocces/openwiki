// 知识图谱：放射状层级布局（可缩放/拖拽/点击跳转），替代横向 Mermaid 流程图。
import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minus, Plus } from "lucide-react";
import type { PageMeta } from "../api.ts";
import { Button } from "./ui/button.tsx";
import { cn } from "../lib/utils.ts";

interface NodePos { page: PageMeta; x: number; y: number; depth: number; color: string }
const COLORS = ["#22c55e", "#3b82f6", "#a855f7", "#f59e0b", "#ef4444", "#14b8a6"];

export function WikiGraph({ pages, titleOf, onNavigate, onFullscreen, compact = false }: {
  pages: PageMeta[];
  titleOf: (p: PageMeta) => string;
  onNavigate: (key: string) => void;
  onFullscreen?: () => void;
  compact?: boolean;
}) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const view = useRef({ zoom, pan });

  useEffect(() => { view.current = { zoom, pan }; }, [zoom, pan]);

  // 滚轮缩放：以光标为焦点，缩放前后光标下的图坐标保持不变
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const { zoom: z, pan } = view.current;
      const next = Math.min(3, Math.max(0.4, z * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
      const ratio = next / z;
      setZoom(next);
      setPan({ x: px - (px - pan.x) * ratio, y: py - (py - pan.y) * ratio });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const { nodes, edges, width, height } = useMemo(() => {
    const depth = new Map<string, number>();
    const root = (p: PageMeta) => !p.parent_key || !pages.some((x) => x.page_key === p.parent_key);
    const walk = (key: string, d: number, seen: Set<string>) => {
      if (seen.has(key) || d > 5) return;
      seen.add(key);
      depth.set(key, Math.max(depth.get(key) ?? 0, d));
      for (const c of pages.filter((p) => p.parent_key === key)) walk(c.page_key, d + 1, seen);
    };
    for (const p of pages.filter(root)) walk(p.page_key, 0, new Set());
    for (const p of pages) if (!depth.has(p.page_key)) depth.set(p.page_key, 0);

    const byDepth = new Map<number, PageMeta[]>();
    for (const p of pages) {
      const d = depth.get(p.page_key) ?? 0;
      byDepth.set(d, [...(byDepth.get(d) ?? []), p]);
    }
    const maxDepth = Math.max(0, ...byDepth.keys());
    const w = compact ? 520 : Math.max(900, maxDepth * 260);
    const h = compact ? 480 : Math.max(680, (Math.max(1, ...[...byDepth.values()].map((v) => v.length)) * 90));
    const cx = w / 2, cy = h / 2;
    const maxRadius = Math.min(w, h) / 2 - 80;
    const out: NodePos[] = [];
    for (const [d, group] of [...byDepth.entries()].sort((a, b) => a[0] - b[0])) {
      // 固定层级半径：浅层也要铺开，避免所有节点挤在中心
      const radius = d === 0 ? maxRadius * 0.12 : maxRadius * Math.min(1, 0.5 + 0.16 * (d - 1));
      group.forEach((p, i) => {
        const angle = (i / group.length) * Math.PI * 2 - Math.PI / 2 + (d % 2) * Math.PI / group.length;
        out.push({
          page: p,
          x: cx + Math.cos(angle) * radius,
          y: cy + Math.sin(angle) * radius,
          depth: d,
          color: COLORS[d % COLORS.length],
        });
      });
    }
    const pos = new Map(out.map((n) => [n.page.page_key, n]));
    const lines = pages
      .filter((p) => p.parent_key && pos.has(p.page_key) && pos.has(p.parent_key))
      .map((p) => ({ from: pos.get(p.parent_key!)!, to: pos.get(p.page_key)! }));
    return { nodes: out, edges: lines, width: w, height: h };
  }, [pages, compact]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1.5 pb-2">
        <span className="mr-auto text-xs text-muted-foreground">{pages.length} 个页面 · 滚轮以光标为中心缩放 · 点击节点打开页面</span>
        {onFullscreen && (
          <Button variant="outline" size="icon-sm" title="全屏查看" onClick={onFullscreen}><Maximize2 className="size-3.5" /></Button>
        )}
        <Button variant="outline" size="icon-sm" title="缩小" onClick={() => setZoom((z) => Math.max(0.5, z - 0.15))}><Minus className="size-3.5" /></Button>
        <Button variant="outline" size="icon-sm" title="放大" onClick={() => setZoom((z) => Math.min(2.5, z + 0.15))}><Plus className="size-3.5" /></Button>
        <Button variant="outline" size="sm" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>重置</Button>
      </div>
      <div
        ref={containerRef}
        className="relative min-h-0 flex-1 cursor-grab overflow-hidden rounded-xl border bg-muted/20 active:cursor-grabbing"
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y }; (e.target as Element).setPointerCapture?.(e.pointerId); }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          setPan({ x: drag.current.px + e.clientX - drag.current.x, y: drag.current.py + e.clientY - drag.current.y });
        }}
        onPointerUp={() => { drag.current = null; }}
      >
        <svg viewBox={`0 0 ${width} ${height}`} className="size-full">
          <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
            {edges.map((e, i) => (
              <line key={i} x1={e.from.x} y1={e.from.y} x2={e.to.x} y2={e.to.y}
                stroke="currentColor" strokeOpacity={0.3} strokeWidth={1.5} className="text-muted-foreground" />
            ))}
            {nodes.map((n) => (
              <g key={n.page.page_key} transform={`translate(${n.x} ${n.y})`} className="cursor-pointer"
                onClick={(ev) => { ev.stopPropagation(); onNavigate(n.page.page_key); }}>
                <circle r={n.depth === 0 ? 9 : 7} fill={n.color} stroke="white" strokeWidth={2} />
                <text y={-14} textAnchor="middle" fontSize={11} fill="currentColor" className="text-foreground select-none">
                  {titleOf(n.page).slice(0, 14)}
                </text>
              </g>
            ))}
          </g>
        </svg>
      </div>
    </div>
  );
}
