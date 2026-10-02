import { Skeleton } from "./ui/skeleton.tsx";

export function ListSkeleton({ rows = 3, rowClassName = "h-8" }: { rows?: number; rowClassName?: string }) {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={`${rowClassName} w-full`} />
      ))}
    </div>
  );
}
