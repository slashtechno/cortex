import * as React from "react";
import { cn } from "../lib/cn.ts";

// Every settings section is "a heading, an optional description, some
// controls, an optional error line" — this is that shape factored out so
// each section only writes what actually differs.
export function FormSection({
  title,
  description,
  error,
  className,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  error?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn(className)}>
      <h2 className="mb-1 text-sm font-semibold">{title}</h2>
      {description && <p className="mb-2 text-xs text-muted-foreground">{description}</p>}
      {children}
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </section>
  );
}
