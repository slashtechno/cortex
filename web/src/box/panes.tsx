import { Tabs } from "@mantine/core";
import { type ReactNode, useState } from "react";
import { useSearchParams } from "react-router";
import classes from "./box.module.css";

/** These stay when another is shown, because they hold what would be lost: a shell, or text not saved yet. */
const kept = ["Terminal", "Files"];

/** Tabs whose choice is in the address, so going back and reloading keep it. */
export function Panes({ panes, first }: { panes: Record<string, () => ReactNode>; first?: string }) {
  const [search, setSearch] = useSearchParams();
  const names = Object.keys(panes);
  const open = names.find((name) => name.toLowerCase() === search.get("show")) ?? first ?? names[0]!;
  const [opened] = useState(() => new Set<string>());
  opened.add(open);
  return (
    <Tabs
      className={classes.panes}
      value={open}
      onChange={(name) =>
        setSearch(
          (before) => {
            before.set("show", name!.toLowerCase());
            return before;
          },
          { replace: true },
        )
      }
    >
      <Tabs.List className={classes.tabs}>
        {names.map((name) => (
          <Tabs.Tab key={name} value={name}>
            {name}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {names.map((name) => (
        <Tabs.Panel
          key={name}
          value={name}
          className={classes.pane}
          keepMounted={kept.includes(name) && opened.has(name)}
        >
          {panes[name]!()}
        </Tabs.Panel>
      ))}
    </Tabs>
  );
}
