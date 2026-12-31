import { Button, Menu, Switch } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Globe, RefreshCw } from "lucide-react";
import { Empty, IconButton, Loaded, Row, Rows, Section } from "../components/ui.tsx";
import { api, send, useAction, useBoxes } from "../lib/api.ts";
import classes from "./box.module.css";

/** The web apps running in a box, and the addresses pouch gives them. */
export function Apps({ box }: { box: string }) {
  const apps = useBoxes().data?.find(({ name }) => name === box)?.apps ?? [];
  const ports = useQuery({
    queryKey: ["ports", box],
    queryFn: () => send(api.boxes[":box"].ports.$get({ param: { box } })),
    staleTime: 0,
    refetchInterval: 10_000,
  });
  const give = useAction((app: { port: number; visibility: "private" | "public" }) =>
    send(api.boxes[":box"].apps.$post({ param: { box }, json: app })),
  );
  const take = useAction((hostname: string) => send(api.apps[":hostname"].$delete({ param: { hostname } })));

  return (
    <div className={classes.padded}>
      <Section
        title="Running now"
        about="Programs in the box that answer on a port."
        action={
          <IconButton
            icon={RefreshCw}
            label="Look again"
            onClick={() => ports.refetch()}
            loading={ports.isFetching}
          />
        }
      >
        <Loaded query={ports}>
          {(running) => {
            // An address stays when its app has stopped, and it must stay possible to take it away.
            const all = new Map(running.map(({ port, program }) => [port, program]));
            for (const { port } of apps) if (!all.has(port)) all.set(port, undefined);
            if (all.size === 0)
              return <Empty>Nothing is running. Ask an agent for a web app, and it shows up here.</Empty>;
            return (
              <Rows>
                {[...all].map(([port, program]) => {
                  const app = apps.find((app) => app.port === port);
                  return (
                    <Row
                      key={port}
                      icon={<Globe size={17} strokeWidth={1.75} />}
                      title={`${program ?? "Not running"}, port ${port}`}
                      about={
                        app
                          ? `${app.url}${app.visibility === "public" ? ", open to everyone" : ""}`
                          : "No address yet"
                      }
                      right={
                        app ? (
                          <Menu position="bottom-end" shadow="md" closeOnItemClick={false}>
                            <Button
                              component="a"
                              href={app.url}
                              target="_blank"
                              rel="noreferrer"
                              rightSection={<ExternalLink size={14} />}
                            >
                              Open
                            </Button>
                            <Menu.Target>
                              <Button>Address</Button>
                            </Menu.Target>
                            <Menu.Dropdown>
                              <Menu.Item component="div">
                                <Switch
                                  label="Anyone with the address can open it"
                                  checked={app.visibility === "public"}
                                  onChange={(event) =>
                                    give.mutate({
                                      port,
                                      visibility: event.currentTarget.checked ? "public" : "private",
                                    })
                                  }
                                />
                              </Menu.Item>
                              <Menu.Item color="red" onClick={() => take.mutate(app.hostname)}>
                                Remove the address
                              </Menu.Item>
                            </Menu.Dropdown>
                          </Menu>
                        ) : (
                          <Button
                            onClick={() => give.mutate({ port, visibility: "private" })}
                            loading={give.isPending}
                          >
                            Give it an address
                          </Button>
                        )
                      }
                    />
                  );
                })}
              </Rows>
            );
          }}
        </Loaded>
      </Section>
    </div>
  );
}
