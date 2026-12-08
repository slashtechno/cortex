// The composer that starts a task, with its model and project; a project in the address preselects it.
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ModelRef } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { Composer } from "./Composer.tsx";
import { sendAttached } from "../lib/attach.ts";
import { ModelListNotes, ModelPicker, useModelLists } from "./ModelPicker.tsx";
import { useProjects } from "../lib/ownership.ts";
import { ProjectPicker } from "./ProjectPicker.tsx";

export function StartTask({ autoFocus, fill }: { autoFocus?: boolean; fill?: { text: string; key: number } }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const lists = useModelLists();
  const choices = useQuery({ queryKey: ["choices"], queryFn: api.choices });
  const projects = useProjects();
  const [params] = useSearchParams();
  const location = useLocation();
  const asked = params.get("project");
  const [picked, setPicked] = useState<string | null>(null);
  // A project named in the address is the choice until another is picked here.
  const wanted = picked ?? asked;
  const projectId = wanted && wanted !== "home" && projects.data?.some((p) => p.id === wanted && !p.isHome) ? wanted : null;
  const setProjectId = (id: string | null) => setPicked(id ?? "home");
  const [chosen, setChosen] = useState<ModelRef | null>(null);
  // Each visit starts from the defaults: a model or project picked here is for the one task.
  useEffect(() => {
    setPicked(null);
    setChosen(null);
  }, [location.key]);
  const project = projects.data?.find((p) => (projectId ? p.id === projectId : p.isHome));
  // A project's default model, else the default model, until one is chosen here.
  const model = chosen ?? project?.model ?? choices.data?.default ?? null;

  // A task made here is kept across a failed upload or send, so a retry does not make a second one.
  const made = useRef<{ id: string; key: string } | null>(null);
  async function start(text: string, files: File[]) {
    if (!model || !project) throw new Error("Choose a model first.");
    const key = `${project.id}:${model.providerId}:${model.model}`;
    if (made.current?.key !== key) made.current = { id: (await api.createTask({ model, ...(projectId ? { projectId } : {}) })).id, key };
    const { id } = made.current;
    await sendAttached(id, `projects/${project.slug}/${id}`, text, files);
    made.current = null;
    await qc.invalidateQueries({ queryKey: ["tasks"] });
    navigate(`/t/${id}`);
  }

  return (
    <div>
      <Composer
        placeholder="Start a task: research, write, or work through something"
        onSend={start}
        draft="new"
        attach
        autoFocus={autoFocus}
        {...(fill ? { fill } : {})}
        {...((location.state as { compose?: boolean } | null)?.compose ? { focusKey: location.key } : {})}
      />
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-2 text-ink-2">
        <span className="flex min-w-0 items-center gap-2">
          <label htmlFor="model" className="font-mono text-1 text-ink-3">
            model
          </label>
          {lists.error ? (
            <span className="text-fail">{lists.error.message}</span>
          ) : (
            <span className="w-80 max-w-[70vw]">
              <ModelPicker id="model" value={model} onChange={setChosen} lists={lists.data ?? []} />
            </span>
          )}
        </span>
        {(projects.data?.length ?? 0) > 1 && (
          <span className="flex min-w-0 items-center gap-2">
            <label htmlFor="project" className="font-mono text-1 text-ink-3">
              project
            </label>
            <span className="w-44">
              <ProjectPicker
                id="project"
                value={project?.id ?? ""}
                onChange={(v) => setProjectId(projects.data!.find((p) => p.id === v)?.isHome ? null : v)}
                projects={projects.data!}
                detail={(p) => (p.mode === "auto" ? "Auto" : "Strict")}
              />
            </span>
          </span>
        )}
      </div>
      {lists.data && (
        <div className="mt-3">
          <ModelListNotes lists={lists.data} />
        </div>
      )}
    </div>
  );
}
