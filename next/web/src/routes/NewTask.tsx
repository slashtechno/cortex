// Home for now: start a task with a model, and on narrow screens the task list below.
import { useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api.ts";
import { defaultModel } from "../lib/hooks.ts";
import { Composer } from "../components/Composer.tsx";
import { ProjectTree } from "../components/ProjectTree.tsx";
import { useProjects } from "../lib/ownership.ts";

export function NewTask() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const models = useQuery({ queryKey: ["models"], queryFn: api.models });
  const [chosen, setChosen] = useState(defaultModel.get());
  const model = models.data?.some((m) => m.id === chosen) ? chosen : (models.data?.[0]?.id ?? null);
  const projects = useProjects();
  const [projectId, setProjectId] = useState<string | null>(null);

  async function start(text: string) {
    if (!model) throw new Error("Choose a model first.");
    const task = await api.createTask(model, projectId ?? undefined);
    await api.send(task.id, text, crypto.randomUUID());
    defaultModel.set(model);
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
        {models.error ? (
          <span className="text-fail">{models.error.message}</span>
        ) : models.data?.length === 0 ? (
          <span>No models on the server. Pull one with <code className="font-mono">ollama pull gemma4:e2b</code>.</span>
        ) : (
          <select
            id="model"
            value={model ?? ""}
            onChange={(e) => setChosen(e.target.value)}
            className="h-8 rounded-1 border border-rule-strong bg-raised px-2 font-mono text-2 text-ink"
          >
            {models.data?.map((m) => <option key={m.id} value={m.id}>{m.id}</option>)}
          </select>
        )}
        </span>
        {(projects.data?.length ?? 0) > 1 && (
          <span className="flex min-w-0 items-center gap-2">
            <label htmlFor="project" className="font-mono text-1 text-ink-3">project</label>
            <select id="project" value={projectId ?? ""} onChange={(e) => setProjectId(e.target.value || null)} className="h-8 max-w-48 rounded-1 border border-rule-strong bg-raised px-2 text-2 text-ink">
              {projects.data?.map((p) => <option key={p.id} value={p.isHome ? "" : p.id}>{p.isHome ? "Home" : p.name}</option>)}
            </select>
          </span>
        )}
      </div>
      <ProjectTree className="mt-10 border-t border-rule pt-2 pb-6 md:hidden" />
    </div>
  );
}
