import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { ListSkeleton } from "./ListSkeleton.tsx";
import { Notice } from "./Notice.tsx";

/** Skeleton while `items` is null, an error line if loading failed, or the empty message. */
export function ListState({
  items,
  error,
  empty,
  skeletons = 3,
}: {
  items: unknown[] | null;
  error?: string | null;
  empty: string;
  skeletons?: number;
}) {
  if (error && !items?.length) return <Notice className="p-3">{error}</Notice>;
  if (items === null) {
    return (
      <div className="p-2">
        <ListSkeleton rows={skeletons} rowClassName="h-7" />
      </div>
    );
  }
  if (items.length === 0) return <p className="p-3 text-xs text-muted-foreground">{empty}</p>;
  return null;
}

/** Scrollable list that shows ListState until there are items. A reload error shows above the rows. */
export function PanelList<T>({
  items,
  error,
  empty,
  getKey,
  renderItem,
  footer,
  className,
}: {
  items: T[] | null;
  error?: string | null;
  empty: string;
  getKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  if (!items?.length) return <ListState items={items} error={error} empty={empty} />;
  return (
    <div className={cn("flex max-h-96 flex-col gap-1 overflow-y-auto p-2", className)}>
      <Notice className="px-1">{error}</Notice>
      {items.map((item) => (
        <div key={getKey(item)}>{renderItem(item)}</div>
      ))}
      {footer}
    </div>
  );
}
