import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

// Standard shadcn/ui utility — merges conditional classNames and resolves
// conflicting Tailwind classes (e.g. two different `p-*` values) predictably.
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
