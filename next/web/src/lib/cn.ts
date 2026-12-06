// Class merging that knows the theme's type scale (text-1 … text-6), which tailwind-merge would otherwise take for colors and drop.
import { createCn } from "cn/config";

export const cn = createCn({ extend: { classGroups: { "font-size": [{ text: ["1", "2", "3", "4", "5", "6"] }] } } });
