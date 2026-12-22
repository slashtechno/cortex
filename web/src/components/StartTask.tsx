// The composer that starts a task, with its model and project in its bar; a project in the address preselects it.
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ModelRef } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { Composer } from "./Composer.tsx";
import { sendAttached } from "../lib/attach.ts";
import { ModelListNotes, ModelPicker, useModelLists } from "./ModelPicker.tsx";
import { useProjects } from "../lib/ownership.ts";
import { MODE_WORD } from "./ModeSwitch.tsx";
import { BrowserPicker } from "./BrowserPicker.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { Cpu, Folder } from "lucide-react";
import { FormError } from "./Form.tsx";

export function StartTask({ fill }: { fill?: { text: string; key: number } }) {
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
  const [browser, setBrowser] = useState<string | null>(null);
  // Each visit starts from the defaults: a model or project picked here is for the one task.
  useEffect(() => {
    setPicked(null);
    setChosen(null);
    setBrowser(null);
  }, [location.key]);
  const project = projects.data?.find((p) => (projectId ? p.id === projectId : p.isHome));
  // A project's default model, else the default model, until one is chosen here.
  const model = chosen ?? project?.model ?? choices.data?.default ?? null;
  // The chosen model's server failing its listing: said here, where another can be picked, before a task fails on it.
  const down = lists.data?.find((l) => l.providerId === model?.providerId && l.error);

  // A task made here is kept across a failed upload or send, so a retry does not make a second one.
  const made = useRef<{ id: string; key: string } | null>(null);
  async function start(text: string, files: File[]) {
    if (!model || !project) throw new Error("Choose a model first.");
    const key = `${project.id}:${model.providerId}:${model.model}:${browser}`;
    if (made.current?.key !== key) made.current = { id: (await api.createTask({ model, browser, ...(projectId ? { projectId } : {}) })).id, key };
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
        fill={fill}
        focusKey={(location.state as { compose?: boolean } | null)?.compose ? location.key : undefined}
        controls={
          <>
            <ModelPicker label="Model" value={model} onChange={setChosen} lists={lists.data} quiet={<Cpu size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />} />
            <BrowserPicker projectId={project?.id} value={browser} onChange={setBrowser} quiet />
            {(projects.data?.length ?? 0) > 1 && (
              <ProjectPicker
                label="Project"
                value={project?.id ?? ""}
                onChange={(v) => setProjectId(projects.data!.find((p) => p.id === v)?.isHome ? null : v)}
                projects={projects.data!}
                detail={(p) => MODE_WORD[p.mode]}
                quiet={<Folder size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />}
              />
            )}
          </>
        }
      />
      <FormError error={lists.error} className="mt-2" />
      {down && (
        <p role="status" className="mt-2 text-2 text-fail">
          {down.providerName} can&apos;t be reached. Choose another model.
        </p>
      )}
      {lists.data && (
        <div className="mt-3">
          <ModelListNotes lists={lists.data} errors={false} />
        </div>
      )}
    </div>
  );
}
