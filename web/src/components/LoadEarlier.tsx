// Older entries a windowed snapshot left out: the page before them loads as this comes into view while `auto`, when `want` asks, or on a tap.
import { useEffect, useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { cn } from "../lib/cn.ts";
import { Button, FormError } from "./Form.tsx";

/** `earlier` is how many items the held window leaves out; nothing is shown when there are none. After a failure only a tap loads again. */
export function LoadEarlier({ earlier, load, auto = true, want = false, className }: { earlier: number; load: () => Promise<unknown>; auto?: boolean; want?: boolean; className?: string }) {
  const page = useMutation({ mutationFn: load });
  const ref = useRef<HTMLDivElement>(null);
  const { mutate, isPending, isError } = page;
  const ready = earlier > 0 && !isPending && !isError;
  // A fresh observer reports whether this is still in view, so a page that leaves it in view is followed by the next.
  useEffect(() => {
    const el = ref.current;
    if (!ready || !auto || !el) return;
    const seen = new IntersectionObserver(([e]) => e?.isIntersecting && mutate());
    seen.observe(el);
    return () => seen.disconnect();
  }, [ready, auto, earlier, mutate]);
  useEffect(() => {
    if (ready && want) mutate();
  }, [ready, want, earlier, mutate]);
  if (earlier <= 0) return null;
  return (
    <div ref={ref} className={cn("flex flex-col items-center gap-1 py-4", className)}>
      <Button disabled={isPending} onClick={() => mutate()}>
        {isPending ? "Loading" : "Load earlier"}
      </Button>
      <FormError error={page.error} />
    </div>
  );
}
