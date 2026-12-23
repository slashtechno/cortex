// The reader's place in a task's thread: a #<seq> link lands on its entry, and entries loaded above leave the one being read where it was.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useLocation } from "react-router";
import type { TaskView } from "@cortex/shared";

// Long enough to spot the message once the page has scrolled to it.
const FOUND_MS = 2000;

const entries = (content: RefObject<HTMLElement | null>) => [...(content.current?.querySelectorAll<HTMLElement>("[data-seq]") ?? [])];

/** On a /t/<id>#<seq> or #<job id> link: leaves the stick-to-bottom lock, centers that entry once it has rendered, and marks it briefly. Returns whether earlier pages must load first. */
export function useScrollToSeq(content: RefObject<HTMLElement | null>, view: TaskView | null, stopScroll: () => void): boolean {
  const { hash, key } = useLocation();
  const job = hash.startsWith("#j_") ? hash.slice(1) : null;
  // Where a job was started; null while its call is not among the loaded entries.
  const start = job ? view?.items.find((i) => i.kind === "tool" && i.job?.id === job)?.seq : undefined;
  const seq = job ? (start ?? null) : /^#\d+$/.test(hash) ? Number(hash.slice(1)) : null;
  // Once per navigation, so a live run's later renders and a rewritten log's snapshot leave the reader where they are.
  const [landed, setLanded] = useState<string | null>(null);
  const first = view?.items[0]?.seq;
  const older = landed !== key && !!view?.earlier && first !== undefined && (seq === null ? !!job : first > seq);
  useEffect(() => {
    if (seq === null || !view || older || landed === key) return;
    // A link to a call lands on the nearest entry before it; one older than the whole log, on the first.
    const all = entries(content);
    const el = ((job && content.current?.querySelector(`[data-job="${CSS.escape(job)}"]`)?.closest<HTMLElement>(".entry")) || all.findLast((e) => Number(e.dataset.seq) <= seq)) ?? all[0];
    if (!el) return;
    setLanded(key);
    stopScroll();
    el.scrollIntoView({ block: "center" });
    el.dataset.found = "";
    setTimeout(() => delete el.dataset.found, FOUND_MS);
  }, [seq, job, key, view, older, landed, content, stopScroll]);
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
