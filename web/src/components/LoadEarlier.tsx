// Older entries a windowed snapshot left out; the page before them comes from the server.
import { useMutation } from "@tanstack/react-query";
import { cn } from "../lib/cn.ts";
import { Button, FormError } from "./Form.tsx";

/** `earlier` is how many items the held window leaves out; nothing is shown when there are none. */
export function LoadEarlier({ earlier, load, className }: { earlier: number; load: () => Promise<void>; className?: string }) {
  const page = useMutation({ mutationFn: load });
  if (earlier <= 0) return null;
  return (
    <div className={cn("flex flex-col items-center gap-1 py-4", className)}>
      <Button disabled={page.isPending} onClick={() => page.mutate()}>
        {page.isPending ? "Loading" : "Load earlier"}
      </Button>
      <FormError error={page.error} />
    </div>
  );
}
