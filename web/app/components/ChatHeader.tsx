import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Archive, ArchiveRestore, Cpu, Eye, FolderKanban, FolderOpen, Menu, MoreHorizontal, SquareTerminal } from "lucide-react";
import type { ChatView, Project, Session } from "@cortex/shared";
import { applySettings, archiveChat, renameChat, type ChatDraft } from "../lib/chatActions.ts";
import { statusLook } from "../lib/status.ts";
import { onEnter } from "../lib/keys.ts";
import { ChatOptions } from "./ChatOptions.tsx";
import { ContextMeter } from "./ContextMeter.tsx";
import { Pill } from "./Pill.tsx";
import { ProviderModelPicker, useModelsForProvider, useProviders } from "./ProviderModelPicker.tsx";
import { SegmentedControl } from "./SegmentedControl.tsx";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.tsx";

export type Panel = "files" | "terminal" | "browser";

function TitleEditor({ session }: { session: Session }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(session.title ?? ""), [session.title]);
  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  async function commit() {
    setEditing(false);
    const next = draft.trim();
    if (next && next !== session.title) await renameChat(session.id, next);
  }

  if (editing) {
    return (
      <Input
        ref={inputRef}
        value={draft}
        aria-label="Chat title"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          onEnter(() => void commit())(e);
          if (e.key === "Escape") {
            setDraft(session.title ?? "");
            setEditing(false);
          }
        }}
        className="h-8 max-w-xs text-sm font-medium"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title="Rename"
      className="focus-ring min-w-0 truncate rounded px-1 text-left text-sm font-medium hover:bg-muted"
    >
      {session.title || "New chat"}
    </button>
  );
}

type ModelValue = Pick<ChatDraft, "provider" | "model" | "reasoningEffort">;

function ModelPopover({ value, disabled, onChange }: { value: ModelValue; disabled: boolean; onChange: (patch: Partial<ModelValue>) => void }) {
  const providers = useProviders();
  const models = useModelsForProvider(value.provider);
  const effortOptions = models.find((m) => m.id === value.model)?.reasoningEffortOptions ?? [];

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 max-w-44 gap-1.5 px-2.5" aria-label="Model">
          <Cpu className="size-3.5" />
          <span className="truncate text-xs">{value.model}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="grid gap-2">
        <ProviderModelPicker
          providers={providers}
          models={models}
          provider={value.provider}
          model={value.model}
          disabled={disabled}
          onChangeProvider={(provider) => onChange({ provider })}
          onChangeModel={(model) => onChange({ model })}
        />
        {effortOptions.length > 0 && (
          <Select
            value={value.reasoningEffort ?? "default"}
            disabled={disabled}
            onValueChange={(v) => onChange({ reasoningEffort: v === "default" ? null : v })}
          >
            <SelectTrigger aria-label="Reasoning effort">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">Reasoning: model default</SelectItem>
              {effortOptions.map((o) => (
                <SelectItem key={o} value={o}>
                  Reasoning: {o}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {disabled && <p className="text-xs text-muted-foreground">The model can change once the agent is not working.</p>}
      </PopoverContent>
    </Popover>
  );
}

function PanelButton({ icon: Icon, label, active, onClick }: { icon: typeof Eye; label: string; active: boolean; onClick: () => void }) {
  return (
    <Button variant={active ? "default" : "outline"} size="sm" className="h-8 gap-1.5 px-2.5" aria-pressed={active} onClick={onClick}>
      <Icon className="size-3.5" />
      <span className="hidden sm:inline">{label}</span>
      <span className="sr-only sm:hidden">{label}</span>
    </Button>
  );
}

/** Title, state, approval mode, model, project and panel toggles for one chat. */
export function ChatHeader({
  session,
  draft,
  onDraft,
  view,
  connected,
  projects,
  open,
  available,
  onToggle,
  onOpenSidebar,
}: {
  session: Session | null;
  // Settings for a chat that does not exist yet; `onDraft` changes them.
  draft: ChatDraft | null;
  onDraft: (patch: Partial<ChatDraft>) => void;
  view: ChatView | null;
  connected: boolean;
  projects: Project[];
  open: Record<Panel, boolean>;
  available: Record<Panel, boolean>;
  onToggle: (panel: Panel) => void;
  onOpenSidebar: () => void;
}) {
  const status = view?.status ?? session?.status ?? "IDLE";
  const look = statusLook(status);
  const project = session?.projectId ? projects.find((p) => p.id === session.projectId) : undefined;
  const working = status === "RUNNING" || status === "WAITING_FOR_CONFIRMATION";

  const settings = session ?? draft;

  const set = (patch: Partial<ChatDraft>) => (session ? void applySettings(session.id, patch) : onDraft(patch));

  return (
    <header className="sticky top-0 z-10 grid gap-2 border-b bg-background/90 px-3 py-2 backdrop-blur sm:px-4">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" className="h-8 w-8 shrink-0 px-0 md:hidden" aria-label="Open chats" onClick={onOpenSidebar}>
          <Menu />
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {session ? <TitleEditor session={session} /> : <span className="px-1 text-sm font-medium">New chat</span>}
          <Pill dot={look.dot} ring={look.ring}>
            {look.label}
          </Pill>
          {!connected && (
            <Pill dot="bg-warning" ring>
              Reconnecting
            </Pill>
          )}
          {project && (
            <Link to={`/projects/${project.id}`} className="focus-ring min-w-0 rounded-full">
              <Pill icon={<FolderKanban className="size-3 shrink-0" />} className="hover:bg-muted">
                {project.name}
              </Pill>
            </Link>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {settings && (
          <SegmentedControl
            compact
            label="Approval mode"
            value={settings.mode}
            onChange={(mode) => set({ mode })}
            options={[
              { value: "strict", label: "Strict", hint: "Asks before every shell command and write." },
              { value: "auto", label: "Auto", hint: "A model decides which calls ask you. It is not a security boundary." },
            ]}
          />
        )}
        {settings && <ModelPopover value={settings} disabled={working} onChange={set} />}
        {settings && <ChatOptions session={session} realBrowser={settings.realBrowserEnabled} onRealBrowser={(on) => set({ realBrowserEnabled: on })} />}
        {session && view && <ContextMeter sessionId={session.id} view={view} />}
        {session && (
          <div className="ml-auto flex items-center gap-2">
            {available.files && <PanelButton icon={FolderOpen} label="Files" active={open.files} onClick={() => onToggle("files")} />}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 w-8 px-0" aria-label="More">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {available.terminal && (
                  <DropdownMenuCheckboxItem checked={open.terminal} onCheckedChange={() => onToggle("terminal")}>
                    <SquareTerminal className="size-3.5" /> Terminal
                  </DropdownMenuCheckboxItem>
                )}
                {available.browser && (
                  <DropdownMenuCheckboxItem checked={open.browser} onCheckedChange={() => onToggle("browser")}>
                    <Eye className="size-3.5" /> Browser
                  </DropdownMenuCheckboxItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void archiveChat(session.id, !session.archived)}>
                  {session.archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
                  {session.archived ? "Restore chat" : "Archive chat"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
    </header>
  );
}
