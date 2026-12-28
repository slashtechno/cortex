// The composer that starts a task, with its mode, model, browser and project in its bar; a project in the address preselects it.
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { UNCATEGORIZED, taskFolder, type Mode, type ModelRef } from "@cortex/shared";
import { api, ApiError, loadError } from "../lib/api.ts";
import { Composer } from "./Composer.tsx";
import { sendAttached } from "../lib/attach.ts";
import { STORED } from "../lib/stored.ts";
import { ModelListNotes, ModelPicker, useModelLists } from "./ModelPicker.tsx";
import { useProjects } from "../lib/ownership.ts";
import { MODE_WORD, ModeSwitch } from "./ModeSwitch.tsx";
import { BrowserPicker } from "./BrowserPicker.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { Folder } from "lucide-react";
import { FormError } from "./Form.tsx";

/** A task made here is kept across a failed upload or send, and across leaving the page, so a retry does not make a second one. */
let made: { id: string; key: string } | null = null;

/** Keyed by visit on Home: the project, model, browser and mode picked here are for the one task. */
export function StartTask() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const lists = useModelLists();
  const choices = useQuery({ queryKey: ["choices"], queryFn: api.choices });
  const projects = useProjects();
  const [params] = useSearchParams();
  const location = useLocation();
  const [picked, setPicked] = useState<string | null>(null);
  // A project named in the address is the choice until another is picked here; one that is gone falls back to Uncategorized.
  const wanted = picked ?? params.get("project");
  const project = projects.data?.find((p) => p.id === wanted) ?? projects.data?.find((p) => p.id === UNCATEGORIZED);
  const [chosen, setChosen] = useState<ModelRef | null>(null);
  const [browser, setBrowser] = useState<string | null>(null);
  const [pickedMode, setPickedMode] = useState<Mode | null>(null);
  // A project's default model, else the default model, until one is chosen here.
  const model = chosen ?? project?.model ?? choices.data?.default ?? null;
  const mode = pickedMode ?? project?.mode;
  // The chosen model's server failing its listing: said here, where another can be picked, before a task fails on it.
  const down = lists.data?.find((l) => l.providerId === model?.providerId && l.error);

  async function start(text: string, files: File[]) {
    if (!model || !project) throw new Error("Choose a model first.");
    const key = `${project.id}:${model.providerId}:${model.model}:${browser}:${mode}`;
    if (made?.key !== key) made = { id: (await api.createTask({ model, browser, mode, projectId: project.id })).id, key };
    const { id } = made;
    await sendAttached(id, taskFolder({ id, parentId: null }), text, files).catch((e) => {
      // The task was deleted since: the next try makes another.
      if (e instanceof ApiError && e.status === 404) made = null;
      throw e;
    });
    made = null;
    await qc.invalidateQueries({ queryKey: ["tasks"] });
    // Someone who went elsewhere while it was sending stays there.
    if (window.location.pathname === location.pathname) navigate(`/t/${id}`);
  }

  return (
    <div>
      <Composer
        placeholder="Start a task: research, write, or work through something"
        onSend={start}
        draft={STORED.draft("new")}
        attach
        focusKey={(location.state as { compose?: boolean } | null)?.compose ? location.key : undefined}
        controls={
          <>
            {mode && <ModeSwitch value={mode} onChange={async (m) => setPickedMode(m)} />}
            <ModelPicker label="Model" value={model} onChange={setChosen} lists={lists.data} quiet />
            <BrowserPicker projectId={project?.id} value={browser} onChange={setBrowser} quiet />
            {(projects.data?.length ?? 0) > 1 && (
              <ProjectPicker
                label="Project"
                value={project?.id ?? ""}
                onChange={setPicked}
                projects={projects.data!}
                detail={(p) => MODE_WORD[p.mode]}
                quiet={<Folder size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />}
              />
            )}
          </>
        }
      />
      <FormError error={loadError(lists)} className="mt-2" />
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
