// Settings, Memory & skills: what tasks suggested, to read and keep or delete; every skill by name and description, a search past eight; the built-in ones, on or off; and a page per skill to edit its SKILL.md.
import { type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, Plus, Save, Search, Trash2 } from "lucide-react";
import type { SkillDetail, SkillSuggestion, SkillSummary } from "@cortex/shared";
import { api, loadError } from "../../lib/api.ts";
import { control } from "../../lib/control.ts";
import { cn } from "../../lib/cn.ts";
import { ago, bytes, count } from "../../lib/format.ts";
import { STORED, useStored } from "../../lib/stored.ts";
import { SEARCH_FROM, filterGroups } from "../../lib/pick.ts";
import { Button, buttonClass, Field, FormError, IconButton, Row, Switch, TextArea } from "../../components/Form.tsx";
import { Chevron, Disclosure } from "../../components/Fold.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { Measure } from "../../components/Entry.tsx";
import { Empty, LoadState, SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";
import { clampStyle } from "../../components/Clamp.tsx";

const LIST = "/settings/memory";
const pageOf = (name: string) => `${LIST}/skills/${name}`;
const APPLY = "Tasks see changes from their next turn.";
const TEMPLATE = "---\nname: \ndescription: \n---\n\n";

const files = (n: number) => count(n, "file");

/** The skills matching every typed word in their name or description. */
function filterSkills(skills: SkillSummary[], query: string): SkillSummary[] {
  const options = skills.map((s) => ({ label: s.name, text: `${s.name} ${s.description}`, s }));
  return (filterGroups([{ label: "", options }], query)[0]?.options ?? []).map((o) => o.s);
}

export function SkillList({ skills }: { skills: SkillSummary[] }) {
  const [query, setQuery] = useState("");
  const shown = filterSkills(skills, query);
  return (
    <>
      {skills.length > SEARCH_FROM && (
        <div className={cn(control, "mb-2 flex items-center gap-2")}>
          <Search size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
          <input
            type="search"
            aria-label="Search skills"
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-3"
          />
        </div>
      )}
      {shown.map((s) => (
        <div key={s.name} className="border-b border-rule">
          <Link to={pageOf(s.name)} className="press -mx-2 flex flex-wrap items-baseline gap-x-4 gap-y-0.5 rounded-1 px-2 py-3">
            <span className="min-w-0 flex-1 basis-60">
              <span className="block font-mono text-2 text-ink">{s.name}</span>
              <span className="text-2 break-words text-ink-2" style={clampStyle(2)}>
                {s.description || "No description"}
              </span>
            </span>
            <Measure>
              {files(s.files)} · {bytes(s.bytes)} · {ago(s.updatedAt)}
            </Measure>
          </Link>
        </div>
      ))}
      {skills.length > 0 && shown.length === 0 && <Empty title="No skill matches" />}
    </>
  );
}

/** A skill the user reads but does not edit here: its name and description, its files on demand, and `aside`. */
function ReadRow({ id, name, description, note, files, aside }: { id: string; name: string; description: string; note?: string; files: Record<string, string>; aside: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-b border-rule py-3">
      <Row className="border-b-0 py-0" aside={aside}>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="press -mx-1 flex w-full items-start gap-1.5 rounded-1 px-1 text-left">
          <Chevron open={open} className="mt-1 text-ink-3" />
          <span className="min-w-0">
            <span className="block font-mono text-2 text-ink">{name}</span>
            <span className="block text-2 text-ink-2">{description || "No description"}</span>
            {note && <span className="block text-2 text-ink-3">{note}</span>}
          </span>
        </button>
      </Row>
      <Disclosure open={open} id={id}>
        {Object.entries(files).map(([path, text]) => (
          <div key={path} className="mt-2">
            <p className="mb-1 font-mono text-1 text-ink-3">{path}</p>
            <pre className="max-h-80 overflow-auto rounded-1 bg-paper-sunk p-3 font-mono text-1 whitespace-pre-wrap break-words text-ink-2">{text}</pre>
          </div>
        ))}
      </Disclosure>
    </li>
  );
}

/** A suggested skill, with Keep and Delete. */
function SuggestionRow({ s }: { s: SkillSuggestion }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const refresh = () => Promise.all(["skillSuggestions", "skills", "needs"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
  const keep = useMutation({
    mutationFn: () => api.keepSkill(s),
    onSuccess: async () => {
      await refresh();
      toast.add({ title: "Skill kept", description: APPLY });
    },
    onError: (e) => {
      void qc.invalidateQueries({ queryKey: ["skillSuggestions"] });
      toast.failed("Not kept")(e);
    },
  });
  const others = Object.keys(s.files).length;
  return (
    <>
      <ReadRow
        id={`suggested-${s.name}`}
        name={s.name}
        description={s.description}
        note={[others > 0 && `SKILL.md and ${files(others)}`, s.replaces && "replaces the skill of this name and its files"].filter(Boolean).join(" · ")}
        files={{ "SKILL.md": s.text, ...s.files }}
        aside={
          <>
            <Button size="sm" disabled={keep.isPending} onClick={() => keep.mutate()}>
              <Check size={14} strokeWidth={1.75} aria-hidden /> Keep
            </Button>
            <IconButton icon={Trash2} label={`Delete ${s.name}`} className="text-fail" onClick={() => setRemoving(true)} />
          </>
        }
      />
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title="Delete skill"
        path={s.name}
        detail="The suggestion is deleted; no task has used it."
        action="Delete"
        onConfirm={async () => {
          await api.discardSkill(s.name);
          await refresh();
        }}
      />
    </>
  );
}

function SuggestedSkills() {
  const suggestions = useQuery({ queryKey: ["skillSuggestions"], queryFn: api.skillSuggestions });
  if (!suggestions.data?.length) return <FormError error={loadError(suggestions)} />;
  return (
    <section aria-label="Suggested skills" className="mb-6">
      <SectionTitle>{`Suggested skills · ${suggestions.data.length}`}</SectionTitle>
      <p className="mb-2 text-2 text-ink-3">Tasks list a skill once you keep it.</p>
      <ul>
        {suggestions.data.map((s) => (
          <SuggestionRow key={s.name} s={s} />
        ))}
      </ul>
    </section>
  );
}

/** The skills that come with Cortex, each turned on or off. */
function BuiltinSkills() {
  const qc = useQueryClient();
  const toast = useToast();
  const builtin = useQuery({ queryKey: ["builtinSkills"], queryFn: api.builtinSkills });
  const set = useMutation({
    mutationFn: ({ name, enabled }: { name: string; enabled: boolean }) => api.setBuiltinSkill(name, enabled),
    onSuccess: (all) => qc.setQueryData(["builtinSkills"], all),
    onError: toast.failed("Not changed"),
  });
  return (
    <section aria-label="Built-in skills" className="mt-6">
      <SectionTitle>Built-in skills</SectionTitle>
      <p className="mb-2 text-2 text-ink-3">These come with Cortex. {APPLY}</p>
      <LoadState of={builtin} />
      <ul>
        {builtin.data?.map((s) => (
          <ReadRow
            key={s.name}
            id={`builtin-${s.name}`}
            name={s.name}
            description={s.description}
            note={s.replaced ? "Tasks use your own skill of this name instead." : undefined}
            files={{ "SKILL.md": s.text }}
            aside={<Switch label={`Use ${s.name}`} checked={s.enabled && !s.replaced} disabled={s.replaced || set.isPending} onChange={(enabled) => set.mutate({ name: s.name, enabled })} />}
          />
        ))}
      </ul>
    </section>
  );
}

export function Skills() {
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  return (
    <>
      <SuggestedSkills />
      <SectionTitle
        aside={
          <Link to={`${LIST}?new`} className={buttonClass("outline", "sm")}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> New skill
          </Link>
        }
      >
        {`Skills${skills.data ? ` · ${skills.data.length}` : ""}`}
      </SectionTitle>
      <p className="mb-2 text-2 text-ink-3">Instructions every task lists by name and description. {APPLY}</p>
      <LoadState of={skills} />
      {skills.data?.length === 0 && <Empty title="No skills" detail="Add one, or keep one a task suggests." />}
      {skills.data && <SkillList skills={skills.data} />}
      <BuiltinSkills />
    </>
  );
}

/** One skill's page, or a new skill's when there is no name in the path; a different skill starts from its own text. */
export function SkillEditor() {
  const { name } = useParams();
  return <Editor key={name} name={name} />;
}

function Editor({ name }: { name: string | undefined }) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const skill = useQuery({ queryKey: ["skill", name], queryFn: () => api.skill(name!), enabled: !!name });
  const [draft, setDraft] = useStored(STORED.skillDraft(name));
  const saved = name ? skill.data?.text : TEMPLATE;
  const text = draft ?? saved ?? "";
  const changed = saved !== undefined && text !== saved;

  const save = useMutation({
    mutationFn: (): Promise<SkillDetail> => (name ? api.updateSkill(name, text) : api.createSkill(text)),
    onSuccess: (s) => {
      qc.setQueryData(["skill", s.name], s);
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["skills"] });
      toast.add({ title: name ? "Skill saved" : "Skill added", description: APPLY });
      if (!name) navigate(pageOf(s.name), { replace: true });
    },
  });

  async function remove() {
    await api.deleteSkill(name!);
    setDraft(null);
    navigate(LIST, { replace: true });
    qc.removeQueries({ queryKey: ["skill", name] });
    void qc.invalidateQueries({ queryKey: ["skills"] });
    toast.add({ title: `${name} deleted`, description: APPLY });
  }

  const d = skill.data;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={LIST} className={cn(buttonClass("quiet"), "-ml-2 gap-1 px-2 max-lg:hidden")}>
          <ChevronLeft size={16} strokeWidth={1.75} aria-hidden /> Skills
        </Link>
        <span className="min-w-0 flex-1 truncate font-mono text-2 text-ink">{name ?? "new skill"}</span>
        {name && d && (
          <Confirm
            trigger={
              <Button variant="danger">
                <Trash2 size={14} strokeWidth={1.75} aria-hidden /> Delete
              </Button>
            }
            title="Delete skill"
            path={`skills/${name}`}
            detail={`Deletes the folder and its ${files(d.files)} (${bytes(d.bytes)}). Backups keep earlier copies.`}
            action="Delete"
            onConfirm={remove}
          />
        )}
        {changed && (
          <Button variant="quiet" disabled={save.isPending} onClick={() => (setDraft(null), save.reset())}>
            Discard
          </Button>
        )}
        {(!name || d) && (
          <Button variant="primary" onClick={() => save.mutate()} disabled={save.isPending || (!!name && !changed)}>
            <Save size={14} strokeWidth={1.75} aria-hidden /> {name ? "Save" : "Add"}
          </Button>
        )}
      </div>
      {name && <LoadState of={skill} />}
      {(!name || d) && (
        <Field label="SKILL.md" error={save.error} hint={name ? APPLY : "Name: lowercase letters, digits and -. The description says when to use it."}>
          {(id, described) => (
            <TextArea
              id={id}
              aria-describedby={described}
              invalid={!!save.error}
              value={text}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "s") {
                  e.preventDefault();
                  if (!save.isPending) save.mutate();
                }
              }}
              spellCheck={false}
              className="min-h-[55dvh] resize-y font-mono text-2 leading-relaxed"
            />
          )}
        </Field>
      )}
      {d && d.others.length > 0 && (
        <div>
          <SectionTitle>{`Other files · ${d.others.length + d.more}`}</SectionTitle>
          {d.others.map((f) => (
            <Row
              key={f.path}
              aside={
                <Measure>
                  {f.files ? `${files(f.files)} · ` : ""}
                  {bytes(f.bytes)}
                </Measure>
              }
            >
              <p className="font-mono text-2 break-all text-ink">{f.path}</p>
            </Row>
          ))}
          {d.more > 0 && <p className="py-2 text-2 text-ink-3">and {d.more} more</p>}
        </div>
      )}
    </div>
  );
}
