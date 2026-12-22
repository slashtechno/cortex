// Settings, Skills: what tasks suggested, to read and keep or delete; every skill by name and description, a search past eight, and a page per skill to edit its SKILL.md.
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, Plus, Save, Search, Trash2 } from "lucide-react";
import type { SkillDetail, SkillSuggestion, SkillSummary } from "@cortex/shared";
import { api, loadError } from "../../lib/api.ts";
import { control } from "../../lib/control.ts";
import { cn } from "../../lib/cn.ts";
import { ago, bytes, count } from "../../lib/format.ts";
import { SEARCH_FROM, filterGroups } from "../../lib/pick.ts";
import { Button, buttonClass, errorText, Field, FormError, IconButton, Row, TextArea } from "../../components/Form.tsx";
import { Chevron, Disclosure } from "../../components/Fold.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { Measure } from "../../components/Entry.tsx";
import { Empty, Loading, SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";
import { clampStyle } from "../../components/Clamp.tsx";

const BASE = "/settings/skills";
// The list lives on Memory & skills; a skill's editor at BASE/<name>.
const LIST = "/settings/memory";
const APPLY = "Tasks see changes from their next turn.";
const TEMPLATE = "---\nname: \ndescription: \n---\n\n";

const files = (n: number) => count(n, "file");

/** The skills matching every typed word in their name or description. */
export function filterSkills(skills: SkillSummary[], query: string): SkillSummary[] {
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
          <Link to={`${BASE}/${s.name}`} className="press -mx-2 flex flex-wrap items-baseline gap-x-4 gap-y-0.5 rounded-1 px-2 py-3">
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

/** A suggested skill: its name and description, its whole text on demand, Keep and Delete. */
function SuggestionRow({ s }: { s: SkillSuggestion }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const refresh = () => {
    for (const key of ["skillSuggestions", "skills", "needs"]) void qc.invalidateQueries({ queryKey: [key] });
  };
  const keep = useMutation({
    mutationFn: () => api.keepSkill(s),
    onSuccess: () => {
      refresh();
      toast.add({ title: "Skill kept", description: APPLY });
    },
    onError: (e) => {
      void qc.invalidateQueries({ queryKey: ["skillSuggestions"] });
      toast.add({ title: "Not kept", description: errorText(e), type: "error" });
    },
  });
  const id = `suggested-${s.name}`;
  return (
    <li className="border-b border-rule py-3">
      <Row
        className="border-b-0 py-0"
        aside={
          <>
            <Button size="sm" disabled={keep.isPending} onClick={() => keep.mutate()}>
              <Check size={14} strokeWidth={1.75} aria-hidden /> Keep
            </Button>
            <IconButton icon={Trash2} label={`Delete ${s.name}`} className="text-fail" onClick={() => setRemoving(true)} />
          </>
        }
      >
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="press -mx-1 flex w-full items-start gap-1.5 rounded-1 px-1 text-left">
          <Chevron open={open} className="mt-1 text-ink-3" />
          <span className="min-w-0">
            <span className="block font-mono text-2 text-ink">{s.name}</span>
            <span className="block text-2 text-ink-2">{s.description || "No description"}</span>
            {(Object.keys(s.files).length > 0 || s.replaces) && (
              <span className="block text-2 text-ink-3">
                {[Object.keys(s.files).length > 0 && `SKILL.md and ${files(Object.keys(s.files).length)}`, s.replaces && "replaces the skill of this name and its files"].filter(Boolean).join(" · ")}
              </span>
            )}
          </span>
        </button>
      </Row>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title="Delete skill"
        path={s.name}
        detail="The suggestion is deleted; no task has used it."
        action="Delete"
        onConfirm={async () => {
          await api.discardSkill(s.name);
          refresh();
        }}
      />
      <Disclosure open={open} id={id}>
        {[["SKILL.md", s.text] as const, ...Object.entries(s.files)].map(([path, text]) => (
          <div key={path} className="mt-2">
            <p className="mb-1 font-mono text-1 text-ink-3">{path}</p>
            <pre className="max-h-80 overflow-auto rounded-1 bg-paper-sunk p-3 font-mono text-1 whitespace-pre-wrap break-words text-ink-2">{text}</pre>
          </div>
        ))}
      </Disclosure>
    </li>
  );
}

function SuggestedSkills() {
  const suggestions = useQuery({ queryKey: ["skillSuggestions"], queryFn: api.skillSuggestions });
  if (loadError(suggestions)) return <FormError error={loadError(suggestions)} />;
  if (!suggestions.data?.length) return null;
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

export function Skills() {
  const [params] = useSearchParams();
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills, enabled: !params.has("new") });
  if (params.has("new")) return <SkillEditor />;
  return (
    <>
      <SuggestedSkills />
      <SectionTitle
        aside={
          <Link to={`${BASE}?new`} className={buttonClass("outline", "sm")}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> New skill
          </Link>
        }
      >
        {`Skills${skills.data ? ` · ${skills.data.length}` : ""}`}
      </SectionTitle>
      <p className="mb-2 text-2 text-ink-3">Instructions every task lists by name and description. {APPLY}</p>
      <FormError error={skills.error} />
      {skills.isPending && <Loading />}
      {skills.data?.length === 0 && <Empty title="No skills" detail="Add one, or keep one a task suggests." />}
      {skills.data && <SkillList skills={skills.data} />}
    </>
  );
}

/** One skill's page, or a new skill's when there is no name in the path. */
export function SkillEditor() {
  const { name } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const skill = useQuery({ queryKey: ["skill", name], queryFn: () => api.skill(name!), enabled: !!name });
  const [draft, setDraft] = useState<string | null>(null);
  const saved = name ? skill.data?.text : TEMPLATE;
  const text = draft ?? saved ?? "";
  const changed = saved !== undefined && text !== saved;

  // A different skill starts from its own text.
  const save = useMutation({
    mutationFn: (): Promise<SkillDetail> => (name ? api.updateSkill(name, text) : api.createSkill(text)),
    onSuccess: (s) => {
      qc.setQueryData(["skill", s.name], s);
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["skills"] });
      toast.add({ title: name ? "Skill saved" : "Skill added", description: APPLY });
      if (!name) navigate(`${BASE}/${s.name}`, { replace: true });
    },
  });
  const { reset } = save;
  useEffect(() => {
    setDraft(null);
    reset();
  }, [name, reset]);

  async function remove() {
    await api.deleteSkill(name!);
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
        <Button variant="primary" onClick={() => save.mutate()} disabled={save.isPending || (!!name && !changed)}>
          <Save size={14} strokeWidth={1.75} aria-hidden /> {name ? "Save" : "Add"}
        </Button>
      </div>
      <FormError error={skill.error} />
      {name && skill.isPending && <Loading />}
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
