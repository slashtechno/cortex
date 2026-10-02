import * as React from "react";
import { Notice } from "./Notice.tsx";

// A heading, optional description, the controls, and an optional error line.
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
    <section className={className}>
      <h2 className="mb-1 text-sm font-semibold">{title}</h2>
      {description && <p className="mb-2 text-xs text-muted-foreground">{description}</p>}
      {children}
      <Notice className="mt-2">{error}</Notice>
    </section>
  );
}
