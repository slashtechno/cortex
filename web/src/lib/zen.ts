// Zen: the task log without tool calls or reasoning, for this browser tab.
import { useState } from "react";

const KEY = "cortex:zen";

export function useZen(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => sessionStorage.getItem(KEY) === "1");
  return [
    on,
    (next) => {
      if (next) sessionStorage.setItem(KEY, "1");
      else sessionStorage.removeItem(KEY);
      setOn(next);
    },
  ];
}
