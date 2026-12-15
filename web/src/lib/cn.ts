// Class merging that knows the theme's type scale (text-1 … text-6), which tailwind-merge would otherwise take for colors and drop.
import { createCn } from "cn/config";

export const cn = createCn({ extend: { classGroups: { "font-size": [{ text: ["1", "2", "3", "4", "5", "6"] }] } } });

/** An action shown on hover or focus where there is a pointer that hovers, and always on touch. Its parent has `group`. */
export const HOVER_REVEAL = "transition-opacity duration-[var(--dur-instant)] focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0";
