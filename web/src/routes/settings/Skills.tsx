// Settings, Skills: every skill by name and description, a search past eight, and a page per skill to edit its SKILL.md.
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Plus, Save, Search, Trash2 } from "lucide-react";
import type { SkillDetail, SkillSummary } from "@cortex/shared";
import { ApiError, api } from "../../lib/api.ts";
import { area, control } from "../../lib/control.ts";
import { cn } from "../../lib/cn.ts";
import { ago, bytes, count } from "../../lib/format.ts";
import { SEARCH_FROM, filterGroups } from "../../lib/pick.ts";
import { Button, Field, FormError } from "../../components/Form.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { Empty, SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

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
            className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-3 max-sm:text-[16px]"
          />
        </div>
      )}
      {shown.map((s) => (
        <Link key={s.name} to={`${BASE}/${s.name}`} className="press -mx-2 flex flex-wrap items-baseline gap-x-4 gap-y-0.5 rounded-1 border-b border-rule px-2 py-3">
          <span className="min-w-0 flex-1 basis-60">
            <span className="block font-mono text-2 text-ink">{s.name}</span>
            <span className="block truncate text-2 text-ink-2">{s.description || "No description"}</span>
          </span>
          <span className="font-mono text-1 text-ink-3 tabular-nums">
            {files(s.files)} · {bytes(s.bytes)} · {ago(s.updatedAt)}
          </span>
        </Link>
      ))}
      {skills.length > 0 && shown.length === 0 && <Empty title="No skill matches" />}
    </>
  );
}

export function Skills() {
  const [params] = useSearchParams();
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills, enabled: !params.has("new") });
  if (params.has("new")) return <SkillEditor />;
  return (
    <>
      <SectionTitle
        aside={
          <Link to={`${BASE}?new`} className="press inline-flex h-9 items-center gap-1.5 rounded-1 border border-rule-strong px-3 text-3 text-ink">
            <Plus size={14} strokeWidth={1.75} aria-hidden /> New skill
          </Link>
        }
      >
        {`Skills${skills.data ? ` · ${skills.data.length}` : ""}`}
      </SectionTitle>
      <p className="mb-2 text-2 text-ink-3">Instructions every task lists by name and description. {APPLY}</p>
      <FormError error={skills.error} />
      {skills.data?.length === 0 && <Empty title="No skills" detail="Add one, or approve one a task writes." />}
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
  // `base`: the saved text the edit started from, so a save refuses to replace a version written since (by a task, or another tab).
  const [draft, setDraftState] = useState<{ text: string; base: string | undefined } | null>(null);
  const saved = name ? skill.data?.text : TEMPLATE;
  const setDraft = (text: string | null) => setDraftState((d) => (text === null ? null : { text, base: d?.base ?? saved }));
  const text = draft?.text ?? saved ?? "";
  const changed = saved !== undefined && text !== saved;

  // A different skill starts from its own text.
  const save = useMutation({
    mutationFn: (): Promise<SkillDetail> => (name ? api.updateSkill(name, text, draft?.base ?? saved) : api.createSkill(text)),
    // Refused as changed: the next save replaces the version that is there now.
    onError: async (e) => {
      if (!(e instanceof ApiError && e.status === 409 && name)) return;
      const now = await qc.fetchQuery({ queryKey: ["skill", name], queryFn: () => api.skill(name) });
      setDraftState((d) => d && { ...d, base: now.text });
    },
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
    toast.add({ title: `${name} removed`, description: APPLY });
  }

  const d = skill.data;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={LIST} className="press -ml-2 inline-flex h-9 items-center gap-1 rounded-1 px-2 text-3 text-ink-2">
          <ChevronLeft size={16} strokeWidth={1.75} aria-hidden /> Skills
        </Link>
        <span className="min-w-0 flex-1 truncate font-mono text-2 text-ink">{name ?? "new skill"}</span>
        {name && d && (
          <Confirm
            trigger={
              <Button variant="danger">
                <Trash2 size={14} strokeWidth={1.75} aria-hidden /> Remove
              </Button>
            }
            title="Remove skill"
            path={`skills/${name}`}
            detail={`Deletes the folder and its ${files(d.files)} (${bytes(d.bytes)}). Backups keep earlier copies.`}
            action="Remove"
            onConfirm={remove}
          />
        )}
        <Button variant="primary" onClick={() => save.mutate()} disabled={save.isPending || (!!name && !changed)}>
          <Save size={14} strokeWidth={1.75} aria-hidden /> {name ? "Save" : "Add"}
        </Button>
      </div>
      <FormError error={skill.error} />
      {(!name || d) && (
        <Field label="SKILL.md" error={save.error} hint={name ? APPLY : "Name: lowercase letters, digits and -. The description says when to use it."}>
          {(id, described) => (
            <textarea
              id={id}
              aria-describedby={described}
              aria-invalid={!!save.error || undefined}
              value={text}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "s") {
                  e.preventDefault();
                  if (!save.isPending) save.mutate();
                }
              }}
              spellCheck={false}
              className={cn(area, "min-h-[55dvh] resize-y font-mono text-2 leading-relaxed aria-[invalid=true]:border-fail max-sm:text-[16px]")}
            />
          )}
        </Field>
      )}
      {d && d.others.length > 0 && (
        <div>
          <SectionTitle>{`Other files · ${d.others.length + d.more}`}</SectionTitle>
          {d.others.map((f) => (
            <div key={f.path} className="flex items-baseline gap-3 border-b border-rule py-2">
              <span className="min-w-0 flex-1 font-mono text-2 break-all text-ink">{f.path}</span>
              <span className="shrink-0 font-mono text-1 text-ink-3 tabular-nums">
                {f.files ? `${files(f.files)} · ` : ""}
                {bytes(f.bytes)}
              </span>
            </div>
          ))}
          {d.more > 0 && <p className="py-2 text-2 text-ink-3">and {d.more} more</p>}
        </div>
      )}
    </div>
  );
}
