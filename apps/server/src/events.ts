// SSE 事件总线：全链路进度（简报第 10 条）从这里推给 UI。
type Listener = (event: ServerEvent) => void;

export type ServerEvent =
  | { type: "job:update"; jobId: number; status: string; progress: unknown; detail?: string }
  | { type: "step:update"; jobId: number; stepId: number; status: string; title: string; detail?: string }
  | { type: "repo:update"; repoId: number; status: string }
  | { type: "page:update"; repoId: number; pageKey: string; status: string }
  | { type: "model:update"; recommended: string | null; freeCount: number; note?: string };

const listeners = new Set<Listener>();

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function publish(event: ServerEvent) {
  for (const fn of listeners) {
    try {
      fn(event);
    } catch (e) {
      console.error("[events] listener error", e);
    }
  }
}
