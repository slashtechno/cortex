// Home for now: start a task with a model, and on narrow screens the task list below.
import { useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ModelRef } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { Composer } from "../components/Composer.tsx";
import { ModelListNotes, ModelPicker, useModelLists } from "../components/ModelPicker.tsx";
import { ProjectTree } from "../components/ProjectTree.tsx";
import { useProjects } from "../lib/ownership.ts";
import { Select } from "../components/Form.tsx";

export function NewTask() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const lists = useModelLists();
  const choices = useQuery({ queryKey: ["choices"], queryFn: api.choices });
  const [chosen, setChosen] = useState<ModelRef | null>(null);
  const model = chosen ?? choices.data?.default ?? null;
  const projects = useProjects();
  const [projectId, setProjectId] = useState<string | null>(null);

  async function start(text: string) {
    if (!model) throw new Error("Choose a model first.");
    const task = await api.createTask({ model, ...(projectId ? { projectId } : {}) });
    await api.send(task.id, text, crypto.randomUUID());
    await qc.invalidateQueries({ queryKey: ["tasks"] });
    navigate(`/t/${task.id}`);
  }

  return (
    <div className="mx-auto flex w-full max-w-[calc(var(--measure)+2*var(--gutter))] flex-col px-[var(--gutter)] pt-10 md:pt-24">
      <h1 className="text-5 font-semibold tracking-tight">New task</h1>
      <p className="mt-1 text-3 text-ink-2">Describe what to do. It runs with the model below.</p>
      <div className="mt-6">
        <Composer placeholder="Research, write, or work through something" onSend={start} autoFocus />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-2 text-ink-2">
        <span className="flex min-w-0 items-center gap-2">
          <label htmlFor="model" className="font-mono text-1 text-ink-3">model</label>
          {lists.error ? (
            <span className="text-fail">{lists.error.message}</span>
          ) : (
            <span className="w-64 max-w-[60vw]">
              <ModelPicker id="model" value={model} onChange={setChosen} lists={lists.data ?? []} />
            </span>
          )}
        </span>
        {(projects.data?.length ?? 0) > 1 && (
          <span className="flex min-w-0 items-center gap-2">
            <label htmlFor="project" className="font-mono text-1 text-ink-3">project</label>
            <span className="w-44">
              <Select id="project" value={projectId ?? "home"} onChange={(v) => setProjectId(v === "home" ? null : v)} groups={[{ label: "", options: projects.data!.map((p) => ({ value: p.isHome ? "home" : p.id, label: p.isHome ? "Home" : p.name, detail: p.mode === "auto" ? "Auto" : "Strict" })) }]} />
            </span>
          </span>
        )}
      </div>
      {lists.data && <div className="mt-3"><ModelListNotes lists={lists.data} /></div>}
      <ProjectTree className="mt-10 border-t border-rule pt-2 pb-6 md:hidden" />
    </div>
  );
}
