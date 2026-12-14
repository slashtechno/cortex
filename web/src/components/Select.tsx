// The one select: a plain popup for a short list; past SEARCH_FROM options or with `search`, a search field, tag chips and, on phones, a sheet.
import { useMemo, useState, type ReactNode } from "react";
import { Select as Base } from "@base-ui/react/select";
import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { backdrop, control } from "../lib/control.ts";
import { SEARCH_FROM, filterGroups, textOf, usefulTags } from "../lib/pick.ts";

/** `tags`: short mono words right of the label, also what filter chips match. `text`: what search matches when the label is not a string. */
export type Option = { value: string; label: ReactNode; detail?: ReactNode; tags?: string[]; text?: string };
export type OptionGroup = { label: string; options: Option[] };

type Props = {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  groups: OptionGroup[];
  placeholder?: string;
  mono?: boolean;
  disabled?: boolean;
  className?: string;
  label?: string;
  /** Tags offered as filter chips in a long list; a chip shows only when it would narrow the list. */
  filters?: string[];
  /** A search field however short the list, for lists that grow (projects, models). */
  search?: boolean;
  /** A frameless trigger with an icon and no tags, for a bar that has its own frame, such as the composer's. */
  quiet?: ReactNode;
};

// Tags give way before the label does; a phone's closed control shows the label alone.
const Tags = ({ tags, className }: { tags: string[]; className?: string }) => <span className={cn("min-w-0 shrink-[99] truncate font-mono text-1 text-ink-3", className)}>{tags.join(" · ")}</span>;

const trigger = "inline-flex items-center justify-between gap-2 text-left data-[disabled]:opacity-50";
const quietTrigger =
  "press inline-flex h-8 min-w-0 max-w-full shrink items-center gap-1.5 rounded-1 px-2 text-left text-2 text-ink-2 outline-none hover:bg-ink-wash focus-visible:bg-ink-wash data-[popup-open]:bg-ink-wash data-[disabled]:opacity-50";
/** The closed control's look: a field, or `quiet`'s frameless chip led by its icon. */
const triggerClass = (p: Pick<Props, "mono" | "quiet" | "className">) => (p.quiet ? cn(quietTrigger, p.className) : cn(control, trigger, p.mono && "font-mono text-2", p.className));
const popup = "rounded-2 border border-rule-strong bg-raised shadow-float outline-none transition-opacity duration-[var(--dur-fast)] data-[ending-style]:opacity-0 data-[starting-style]:opacity-0";
const group = "[&+&]:mt-1 [&+&]:border-t [&+&]:border-rule [&+&]:pt-1";
const groupLabel = "px-2.5 py-1 text-1 font-medium text-ink-3";
const row = "grid min-h-[var(--row)] cursor-default grid-cols-[1rem_minmax(0,1fr)] items-center gap-2 rounded-1 px-2.5 py-1.5 text-3 text-ink outline-none select-none data-[highlighted]:bg-ink-wash";

function RowText({ o, label }: { o: Option; label: ReactNode }) {
  return (
    <span className="col-start-2 min-w-0">
      <span className="flex items-baseline gap-3">
        {label}
        {o.tags?.length ? <Tags tags={o.tags} /> : null}
      </span>
      {o.detail && <span className="block font-sans text-1 text-ink-3">{o.detail}</span>}
    </span>
  );
}

const Chevrons = () => <ChevronsUpDown size={14} strokeWidth={1.75} aria-hidden />;

/** A select of `options`, or of `groups` (models by provider). `value` "" shows the placeholder. */
export function Select({ options, groups, ...rest }: Omit<Props, "groups"> & ({ groups: OptionGroup[]; options?: never } | { options: Option[]; groups?: never })) {
  const p: Props = { ...rest, groups: groups ?? [{ label: "", options: options! }] };
  const count = p.groups.reduce((n, g) => n + g.options.length, 0);
  return p.search || count > SEARCH_FROM ? <SearchSelect {...p} /> : <ShortSelect {...p} />;
}

function ShortSelect({ id, value, onChange, groups, placeholder, mono, disabled, className, label, quiet }: Props) {
  const options = groups.flatMap((g) => g.options);
  const items = options.map((o) => ({ value: o.value, label: o.label }));
  const chosen = options.find((o) => o.value === value);
  return (
    <Base.Root items={items} value={value || null} onValueChange={(v) => v !== null && onChange(String(v))} disabled={disabled}>
      <Base.Trigger id={id} aria-label={label} className={triggerClass({ mono, quiet, className })}>
        {quiet}
        <Base.Value className="mr-auto min-w-0 truncate data-[placeholder]:text-ink-3" placeholder={placeholder ?? "Choose"} />
        {!quiet && chosen?.tags?.length ? <Tags tags={chosen.tags} className="max-sm:hidden" /> : null}
        <Base.Icon className="shrink-0 text-ink-3">
          <Chevrons />
        </Base.Icon>
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50 outline-none">
          <Base.Popup className={cn(popup, "max-h-[min(24rem,var(--available-height))] min-w-[var(--anchor-width)] overflow-y-auto p-1")}>
            {groups.map((g) => (
              <Base.Group key={g.label} className={group}>
                {groups.length > 1 || g.label ? <Base.GroupLabel className={groupLabel}>{g.label}</Base.GroupLabel> : null}
                {g.options.map((o) => (
                  <Base.Item key={o.value} value={o.value} className={cn(row, mono && "font-mono text-2")}>
                    <Base.ItemIndicator className="col-start-1">
                      <Check size={14} strokeWidth={1.75} aria-hidden />
                    </Base.ItemIndicator>
                    <RowText o={o} label={<Base.ItemText className="block min-w-0 flex-1 truncate">{o.label}</Base.ItemText>} />
                  </Base.Item>
                ))}
              </Base.Group>
            ))}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

type Section = { label: string; items: Option[] };

// On a phone the popup is a sheet under the top edge, so the on-screen keyboard never covers the search field.
const sheet = "max-sm:fixed! max-sm:inset-x-2! max-sm:top-2! max-sm:bottom-auto! max-sm:left-2! max-sm:transform-none!";

function SearchSelect({ id, value, onChange, groups, placeholder, mono, disabled, className, label, filters, quiet }: Props) {
  const [query, setQuery] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const chosen = groups.flatMap((g) => g.options).find((o) => o.value === value) ?? null;
  const chips = useMemo(() => usefulTags(groups, filters ?? []), [groups, filters]);
  const sections = (gs: OptionGroup[]): Section[] => gs.map((g) => ({ label: g.label, items: g.options }));
  const shown = filterGroups(groups, query, tags);
  const toggle = (t: string) => setTags((now) => (now.includes(t) ? now.filter((x) => x !== t) : [...now, t]));
  return (
    <Combobox.Root<Option>
      items={sections(groups)}
      filteredItems={sections(shown)}
      value={chosen}
      onValueChange={(o) => o && onChange(o.value)}
      inputValue={query}
      onInputValueChange={setQuery}
      onOpenChangeComplete={(open) => {
        if (open) return;
        setQuery("");
        setTags([]);
      }}
      isItemEqualToValue={(a, b) => a.value === b.value}
      itemToStringLabel={textOf}
      autoHighlight
      disabled={disabled}
    >
      <Combobox.Trigger id={id} aria-label={label} className={triggerClass({ mono, quiet, className })}>
        {quiet}
        <span className={cn("mr-auto min-w-0 truncate", !chosen && "text-ink-3")}>{chosen ? chosen.label : (placeholder ?? "Choose")}</span>
        {!quiet && chosen?.tags?.length ? <Tags tags={chosen.tags} className="max-sm:hidden" /> : null}
        <Combobox.Icon className="shrink-0 text-ink-3">
          <Chevrons />
        </Combobox.Icon>
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Backdrop className={cn(backdrop, "duration-[var(--dur-fast)] data-[ending-style]:duration-[var(--dur-fast)] sm:hidden")} />
        <Combobox.Positioner align="start" sideOffset={4} className={cn("z-50 outline-none", sheet)}>
          <Combobox.Popup aria-label={label ?? "Choose"} className={cn(popup, "flex w-[max(var(--anchor-width),18rem)] max-w-[var(--available-width)] flex-col max-sm:w-full max-sm:max-w-none")}>
            <div className="flex h-11 shrink-0 items-center gap-2 border-b border-rule px-3 text-ink-3 sm:h-10">
              <Search size={14} strokeWidth={1.75} aria-hidden />
              <Combobox.Input placeholder="Search" aria-label="Search" className="h-full min-w-0 flex-1 bg-transparent text-3 text-ink outline-none placeholder:text-ink-3 max-sm:text-[16px]" />
            </div>
            {chips.length > 0 && (
              <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-rule px-2.5 py-2">
                {chips.map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={tags.includes(t)}
                    // The search field keeps focus, so typing and arrow keys go on working.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => toggle(t)}
                    className="press h-7 rounded-full border border-rule-strong px-2.5 font-mono text-1 text-ink-2 aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-paper"
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
            <Combobox.Empty>
              <p className="px-3 py-4 text-2 text-ink-3">Nothing matches.</p>
            </Combobox.Empty>
            <Combobox.List className="max-h-[min(20rem,calc(var(--available-height)-6rem))] overflow-y-auto overscroll-contain p-1 empty:p-0 max-sm:max-h-[45dvh]">
              {(g: Section) => (
                <Combobox.Group key={g.label} items={g.items} className={group}>
                  {groups.length > 1 || g.label ? <Combobox.GroupLabel className={groupLabel}>{g.label}</Combobox.GroupLabel> : null}
                  <Combobox.Collection>
                    {(o: Option) => (
                      <Combobox.Item key={o.value} value={o} className={cn(row, mono && "font-mono text-2")}>
                        <Combobox.ItemIndicator className="col-start-1">
                          <Check size={14} strokeWidth={1.75} aria-hidden />
                        </Combobox.ItemIndicator>
                        <RowText o={o} label={<span className="block min-w-0 flex-1 truncate">{o.label}</span>} />
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
