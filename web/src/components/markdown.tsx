import { Anchor, Code, Table, Typography } from "@mantine/core";
import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import classes from "./markdown.module.css";

/** Text an agent wrote. HTML in it is shown as text, and pictures from other sites are links: loading one tells its site. */
export const Markdown = memo(({ children }: { children: string }) => (
  <Typography className={classes.text}>
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ href, children }) => (
          <Anchor href={href} target="_blank" rel="noreferrer">
            {children}
          </Anchor>
        ),
        img: ({ src, alt }) => (
          <Anchor href={String(src)} target="_blank" rel="noreferrer">
            {alt || String(src)}
          </Anchor>
        ),
        pre: ({ children }) => <pre>{children}</pre>,
        code: ({ className, children }) =>
          className || String(children).includes("\n") ? <code>{children}</code> : <Code>{children}</Code>,
        table: ({ children }) => (
          <Table.ScrollContainer minWidth={300}>
            <Table>{children}</Table>
          </Table.ScrollContainer>
        ),
      }}
    >
      {children}
    </ReactMarkdown>
  </Typography>
));
