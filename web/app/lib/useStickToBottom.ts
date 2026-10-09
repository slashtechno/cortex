import { useEffect, useLayoutEffect, useRef } from "react";

/**
 * Lands on the latest message when `resetKey` changes, then follows new content unless the user
 * has scrolled up to read history.
 */
export function useStickToBottom(resetKey: string | null, content: unknown) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  // Our own scrollTop assignment still fires a scroll event that can read a stale scrollHeight and
  // flip stickRef false for good; the next event after we scroll is ignored.
  const ignoreNextScrollRef = useRef(false);

  function scrollToBottom() {
    const el = scrollRef.current;
    if (!el) return;
    ignoreNextScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
  }

  function onScroll() {
    if (ignoreNextScrollRef.current) {
      ignoreNextScrollRef.current = false;
      return;
    }
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
  }

  useLayoutEffect(() => {
    stickRef.current = true;
    scrollToBottom();
  }, [resetKey]);

  useEffect(() => {
    if (stickRef.current) scrollToBottom();
  }, [content]);

  return { scrollRef, onScroll };
}
