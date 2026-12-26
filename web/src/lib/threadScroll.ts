// The reader's place in a task's thread: a link to a message or a call lands on it, and entries loaded above leave the one being read where it was.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useLocation, type To } from "react-router";
import type { TaskItem, TaskView } from "@cortex/shared";

// Long enough to spot the message once the page has scrolled to it.
const FOUND_MS = 2000;

const entries = (content: RefObject<HTMLElement | null>) => [...(content.current?.querySelectorAll<HTMLElement>("[data-seq]") ?? [])];

const hashOf = (id: string) => `#${encodeURIComponent(id)}`;

/** Where a call shows in its task's log: `id` is its own or its job's. */
export const callLink = (taskId: string | null, id: string, search = ""): To => ({ pathname: `/t/${taskId}`, search, hash: hashOf(id) });

/** The item a link's hash names: a call by its id or its job's, or what was logged at a seq, where a step's text stands before its calls. */
export function linkedItem(items: TaskItem[], hash: string): TaskItem | undefined {
  const call = items.find((i) => i.kind === "tool" && (hashOf(i.callId) === hash || (i.job && hashOf(i.job.id) === hash)));
  if (call) return call;
  const at = items.filter((i) => hash === `#${i.seq}`);
  return at.find((i) => i.kind !== "assistant" || i.text.trim()) ?? at[0];
}

/** On a link to a message or a call: leaves the stick-to-bottom lock, centers it once it has rendered, and marks it briefly. Returns whether earlier pages must load first. */
export function useScrollToLinked(content: RefObject<HTMLElement | null>, view: TaskView | null, stopScroll: () => void): boolean {
  const { hash, key } = useLocation();
  const item = view ? linkedItem(view.items, hash) : undefined;
  const seq = item?.seq ?? (/^#\d+$/.test(hash) ? Number(hash.slice(1)) : null);
  // Once per navigation, so a live run's later renders and a rewritten log's snapshot leave the reader where they are.
  const [landed, setLanded] = useState<string | null>(null);
  const first = view?.items[0]?.seq;
  const older = landed !== key && !!hash && !item && !!view?.earlier && first !== undefined && (seq === null || first > seq);
  useEffect(() => {
    if (seq === null || !view || older || landed === key) return;
    const all = entries(content);
    // A call with no line, as with steps hidden, lands on the nearest entry before it; one older than the whole log, on the first.
    const el = (item?.kind === "tool" && content.current?.querySelector<HTMLElement>(`[data-call="${CSS.escape(item.callId)}"]`)) || (all.findLast((e) => Number(e.dataset.seq) <= seq) ?? all[0]);
    if (!el) return;
    setLanded(key);
    stopScroll();
    // The fold it opened is full height at once, or the page would still grow under the scroll.
    for (const a of el.closest(".entry")?.getAnimations?.({ subtree: true }) ?? []) if (a instanceof CSSTransition) a.finish();
    el.scrollIntoView({ block: "center" });
    el.dataset.found = "";
    setTimeout(() => delete el.dataset.found, FOUND_MS);
  }, [seq, item, key, view, older, landed, content, stopScroll]);
  return older;
}

/** Wraps loading earlier entries so the entry at the top of the view stays put when they land above it; at the bottom, stick-to-bottom holds the place. */
export function useKeepPlace(scroll: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, view: TaskView | null, atBottom: boolean) {
  const held = useRef<{ seq: string; offset: number } | null>(null);
  // Set while a page is in flight; the landing clears it, so its own scroll event marks nothing.
  const armed = useRef(false);
  const bottom = useRef(atBottom);
  bottom.current = atBottom;
  const top = (el: Element) => el.getBoundingClientRect().top - (scroll.current?.getBoundingClientRect().top ?? 0);
  // Restoring an entry's own offset is a no-op where the browser's scroll anchoring already kept it.
  useLayoutEffect(() => {
    const h = held.current;
    const box = scroll.current;
    held.current = null;
    armed.current = false;
    const el = h && content.current?.querySelector(`[data-seq="${h.seq}"]`);
    if (box && el) box.scrollTop += top(el) - h.offset;
  }, [view?.items[0]?.seq]);
  return async (load: () => Promise<boolean>) => {
    const box = scroll.current;
    if (!box) return void (await load());
    // Taken again on every scroll while the page is in flight, so reading on meanwhile is not undone when it lands.
    const mark = () => {
      if (!armed.current) return;
      const el = bottom.current ? undefined : entries(content).find((e) => e.getBoundingClientRect().bottom > box.getBoundingClientRect().top);
      held.current = el?.dataset.seq ? { seq: el.dataset.seq, offset: top(el) } : null;
    };
    armed.current = true;
    mark();
    box.addEventListener("scroll", mark, { passive: true });
    try {
      // A page dropped or refused adds nothing above, so nothing is held for a later change to act on.
      if (!(await load())) held.current = null;
    } catch (e) {
      held.current = null;
      throw e;
    } finally {
      armed.current = false;
      box.removeEventListener("scroll", mark);
    }
  };
}
