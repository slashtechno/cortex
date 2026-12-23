// The task's browser, live: watch the agent's steps, take control to click and type (a captcha, a sign-in), and hand it back. The user's own browser is only watched.
import { Tabs } from "@base-ui/react/tabs";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Globe, Hand, Keyboard, LoaderCircle, RotateCw, X } from "lucide-react";
import { isBrowserTool, type LiveStep, type TaskItem, type ToolItem } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { floatClass } from "../lib/control.ts";
import { addressOf } from "../lib/browserInput.ts";
import { isHandover, useLiveBrowser } from "../lib/liveBrowser.ts";
import { usePageInput } from "../lib/pageInput.ts";
import { Button, errorText, IconButton, TextInput } from "./Form.tsx";
import { Clamp } from "./Clamp.tsx";

const isBrowser = (i: TaskItem): i is ToolItem => i.kind === "tool" && isBrowserTool(i.tool);

export function BrowserPanel({ taskId, items, onClose }: { taskId: string; items: TaskItem[]; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const typer = useRef<HTMLTextAreaElement>(null);
  const live = useLiveBrowser(taskId, canvas);
  const { state, tabs, meta, size, send } = live;
  // Its name, when it is the user's own.
  const theirs = state?.watching;
  const mine = state?.control === "you";
  const open = !!state?.open;
  const handover = items.findLast((i): i is ToolItem => isBrowser(i) && isHandover(i) && i.state === "waiting" && !!i.actionId);
  const stepping = items.some((i) => isBrowser(i) && !isHandover(i) && i.state === "running");
  const active = tabs.find((t) => t.active);
  // What the user is typing; otherwise the address shows the page's.
  const [editingAddress, setTyped] = useState<string | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [hint, setHint] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const error = failed ?? live.error;
  const dismiss = () => (setFailed(null), live.clearError());

  // The stage's size: the frame fits it, and with control the page is sized to it.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ width: Math.floor(e!.contentRect.width), height: Math.floor(e!.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const viewport = () => ({ width: box.width, height: box.height, scale: Math.min(2, Math.max(1, devicePixelRatio || 1)) });
  const step = (step: LiveStep) => send({ type: "step", step });
  const take = () => send({ type: "control", take: true, ...viewport() });
  const giveBack = () => send({ type: "control", take: false });
  const input = usePageInput({ canvas, typer, meta, on: mine, send });

  useEffect(() => {
    if (!mine || !box.width || !size || (Math.abs(size.width - box.width) < 3 && Math.abs(size.height - box.height) < 3)) return;
    const t = setTimeout(() => step({ kind: "viewport", ...viewport() }), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine, box.width, box.height]);

  // A page the user opened themselves comes up with control, since they opened it to use it.
  const wantControl = useRef(false);
  const openPage = (url: string) => {
    if (!open) wantControl.current = true;
    step({ kind: "open", url });
  };
  useEffect(() => {
    if (open && wantControl.current && state?.control === null) {
      wantControl.current = false;
      take();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, state?.control]);

  // The task's own steps may open a browser while the panel waits on an empty one.
  const steps = items.filter(isBrowser).length;
  useEffect(() => {
    if (!open) send({ type: "check" });
  }, [steps, open, send]);

  const address = editingAddress ?? active?.url ?? state?.last?.url ?? "";

  function go(e: FormEvent) {
    e.preventDefault();
    if (!address.trim()) return;
    setTyped(null);
    openPage(addressOf(address));
    (document.activeElement as HTMLElement | null)?.blur();
  }

  async function decide(d: "approve" | "deny") {
    if (!handover?.actionId) return;
    setDeciding(true);
    setFailed(null);
    try {
      if (mine) giveBack();
      await api.decide(handover.actionId, d);
    } catch (e) {
      setFailed(errorText(e));
    } finally {
      setDeciding(false);
    }
  }

  const fit = size && box.width ? Math.min(1, box.width / size.width, box.height / size.height) : 1;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-1 border-b border-rule px-[var(--gutter)]">
        {!theirs &&
          (
            [
              ["back", ArrowLeft, "Back"],
              ["forward", ArrowRight, "Forward"],
              ["reload", RotateCw, "Reload"],
            ] as const
          ).map(([kind, Icon, label]) => (
            <IconButton
              key={kind}
              icon={Icon}
              label={label}
              title={mine ? label : "Take control to use the page"}
              disabled={!mine}
              onClick={() => step({ kind })}
              className={cn(kind === "forward" && "max-sm:hidden")}
            />
          ))}
        <form onSubmit={go} className={cn("min-w-0 flex-1", !theirs && "ml-1")}>
          <TextInput
            mono
            aria-label="Address"
            value={address}
            onChange={(e) => setTyped(e.target.value)}
            onFocus={(e) => (setTyped(address), e.currentTarget.select())}
            onBlur={() => setTyped(null)}
            readOnly={!!theirs || (open && !mine)}
            placeholder={theirs ? `No page open in ${theirs}` : "Search or address"}
            inputMode="url"
            autoCorrect="off"
            className={cn("h-8", (theirs || (open && !mine)) && "text-ink-2")}
          />
        </form>
        <IconButton icon={X} label="Close" size="lg" onClick={onClose} className="-mr-2" />
      </div>

      {tabs.length > 1 && (
        <Tabs.Root value={active?.tabId ?? null} onValueChange={(id) => step({ kind: "tab", id: id as (typeof tabs)[number]["tabId"] })}>
          <Tabs.List aria-label="Tabs" className="flex shrink-0 gap-1 overflow-x-auto border-b border-rule px-[var(--gutter)] py-1.5">
            {tabs.map((t) => (
              <Tabs.Tab
                key={t.tabId}
                value={t.tabId}
                disabled={!mine && !t.active}
                title={t.url}
                className="press h-7 max-w-48 shrink-0 truncate pointer-coarse:h-8 rounded-1 px-2.5 text-2 text-ink-2 data-[active]:bg-ink-wash data-[active]:text-ink data-[disabled]:opacity-50"
              >
                {t.title || t.url || "New tab"}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs.Root>
      )}

      <div
        hidden={!open && !handover && !error}
        className={cn("flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-[var(--gutter)] py-1.5 text-2", handover ? "border-signal bg-signal-wash" : "border-rule")}
      >
        <p className="flex min-w-0 flex-1 items-center gap-2">
          {handover ? (
            <>
              <Hand size={15} strokeWidth={1.75} aria-hidden className="shrink-0 text-signal-ink" />
              <span className="min-w-0 font-medium text-ink">{String(handover.args.reason ?? "Take over the browser")}</span>
            </>
          ) : mine ? (
            <span className="text-ink">You have control</span>
          ) : state?.control === "other" ? (
            <span className="text-ink-2">In use on another device</span>
          ) : stepping ? (
            <>
              <LoaderCircle size={14} strokeWidth={1.75} aria-hidden className="shrink-0 animate-spin text-ink-3" />
              <span className="text-ink-2">Running a browser step</span>
            </>
          ) : (
            <span className="text-ink-2">{theirs ? `Watching ${theirs}` : "Watching"}</span>
          )}
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          {mine && <IconButton icon={Keyboard} label="Keyboard" onClick={() => typer.current?.focus()} className="pointer-fine:hidden" />}
          {open && !mine && !theirs && (
            <Button variant={handover ? "primary" : "outline"} size="sm" onClick={take}>
              Take control
            </Button>
          )}
          {mine && !handover && (
            <Button size="sm" onClick={giveBack}>
              Hand back
            </Button>
          )}
          {handover && (
            <>
              <Button variant="quiet" size="sm" disabled={deciding} onClick={() => void decide("deny")}>
                Skip
              </Button>
              {(mine || theirs) && (
                <Button variant="primary" size="sm" disabled={deciding} onClick={() => void decide("approve")}>
                  {deciding ? "Handing back" : "Done"}
                </Button>
              )}
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="flex w-full items-center gap-2 text-fail">
            <span className="min-w-0 flex-1 wrap-anywhere">{error}</span>
            <IconButton icon={X} label="Dismiss" size="xs" onClick={dismiss} />
          </p>
        )}
      </div>

      <div ref={stage} className="relative min-h-0 flex-1 overflow-hidden bg-paper-sunk">
        <div className="absolute inset-0 flex items-start justify-center">
          <canvas
            ref={canvas}
            tabIndex={mine ? 0 : -1}
            aria-label={mine ? "The page; you have control" : "The page"}
            {...(mine ? input.page : { onPointerDown: () => setHint(true) })}
            style={size ? { width: size.width * fit, height: size.height * fit } : { display: "none" }}
            className={cn("block bg-raised outline-none", mine ? "cursor-default touch-none ring-2 ring-signal ring-inset" : "cursor-not-allowed")}
          />
        </div>
        <textarea
          ref={typer}
          aria-label="Type into the page"
          tabIndex={-1}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          {...input.text}
          className="pointer-events-none absolute top-0 left-0 size-px resize-none text-base opacity-0"
        />

        {hint && !mine && !theirs && open && (
          <div className="absolute inset-x-0 bottom-4 flex justify-center px-4">
            <p className={cn(floatClass, "flex items-center gap-3 px-3 py-2 text-2")}>
              Take control to use the page
              <Button variant="primary" size="sm" onClick={() => (setHint(false), take())}>
                Take control
              </Button>
            </p>
          </div>
        )}

        {live.link !== "live" ? (
          <Cover>
            <LoaderCircle size={18} strokeWidth={1.75} aria-hidden className="animate-spin text-ink-3" />
            <p>{live.link === "connecting" ? "Connecting" : "Reconnecting"}</p>
          </Cover>
        ) : state && !open ? (
          <Cover>
            <Globe size={22} strokeWidth={1.5} aria-hidden className="text-ink-3" />
            {state.last ? (
              <>
                <p className="text-ink">{theirs ? (handover ? `Your turn in ${theirs}` : `Not using ${theirs} now`) : "The browser closed"}</p>
                <div className="w-full">
                  <Clamp lines={2} className="font-mono text-1 break-all text-ink-3">
                    {state.last.url}
                  </Clamp>
                </div>
                {!theirs && (
                  <Button variant="primary" onClick={() => openPage(state.last!.url)}>
                    Reopen
                  </Button>
                )}
              </>
            ) : (
              <>
                <p className="text-ink">No page open</p>
                <p className="text-ink-3">{theirs ? `Pages the task opens in ${theirs} show here.` : "Enter an address above, or ask in the task."}</p>
              </>
            )}
          </Cover>
        ) : (
          open &&
          !size && (
            <Cover>
              <LoaderCircle size={18} strokeWidth={1.75} aria-hidden className="animate-spin text-ink-3" />
              <p>Loading the page</p>
            </Cover>
          )
        )}
      </div>
    </div>
  );
}

function Cover({ children }: { children: React.ReactNode }) {
  return <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-2 text-ink-2">{children}</div>;
}
