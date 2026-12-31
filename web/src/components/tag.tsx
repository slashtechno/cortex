import { CloseButton } from "@mantine/core";
import type { ReactNode } from "react";
import classes from "./composer.module.css";

/** Something that is on for this message, with a way to turn it off. */
export const Tag = ({ children, onRemove }: { children: ReactNode; onRemove: () => void }) => (
  <span className={classes.tag}>
    <span>{children}</span>
    <CloseButton size="sm" aria-label="Remove" onClick={onRemove} />
  </span>
);
