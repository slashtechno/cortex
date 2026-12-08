// Settings, Models: the model servers, then the default for new tasks, the one for background work, the Auto reviewer and the search model.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { decisionModel, type ModelChoices, type ModelRef } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Button, Row, errorText } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { ModelListNotes, ModelPicker, useModelLists, type ModelUse } from "../../components/ModelPicker.tsx";
import { useToast } from "../../components/Toaster.tsx";
import { Providers } from "./Providers.tsx";

const CHOICES: { key: keyof ModelChoices; label: string; detail: string; use?: ModelUse }[] = [
  { key: "default", label: "Default", detail: "For new tasks, and tasks whose provider is gone." },
  { key: "background", label: "Background", detail: "Compacts long tasks. Unset: uses Default." },
  { key: "reviewer", label: "Reviewer", detail: "Decides calls in Auto. Unset: Auto asks instead.", use: "reviewer" },
  { key: "search", label: "Search", detail: "Finds chats by meaning. Unset: words only.", use: "search" },
];

/** How far the search model has got, and its last failure. */
function IndexStatus() {
  const index = useQuery({ queryKey: ["searchIndex"], queryFn: api.searchIndex });
  if (!index.data) return null;
  const { done, total, error } = index.data;
  return (
    <>
      <p className="text-2 text-ink-2 tabular-nums">{done < total ? `Indexing ${done} of ${total} messages` : `${total} messages indexed`}</p>
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
    </>
  );
}
export function Models() {
  const qc = useQueryClient();
  const toast = useToast();
  const lists = useModelLists();
  const choices = useQuery({ queryKey: ["choices"], queryFn: api.choices });
  const [errors, setErrors] = useState<Partial<Record<keyof ModelChoices, string>>>({});

  // Only a listed decision model with no reported window; other reviewers get the task window, and an unreachable provider says so itself.
  const reviewer = choices.data?.reviewer;
  const provider = reviewer && lists.data?.find((l) => l.providerId === reviewer.providerId);
  const listed = provider?.models.find((m) => m.id === reviewer?.model);
  const windowUnknown = !!provider && !!listed && decisionModel(provider.kind, listed.capabilities) && !listed.ownWindow;

  async function choose(key: keyof ModelChoices, ref: ModelRef | null) {
    setErrors((e) => ({ ...e, [key]: undefined }));
    try {
      qc.setQueryData(["choices"], await api.setChoices({ [key]: ref }));
      await qc.invalidateQueries({ queryKey: ["setup"] });
      toast.add({ title: ref ? `${CHOICES.find((c) => c.key === key)!.label} model set to ${ref.model}` : `${CHOICES.find((c) => c.key === key)!.label} model cleared` });
    } catch (e) {
      setErrors((x) => ({ ...x, [key]: errorText(e) }));
    }
  }

  return (
    <>
      <Providers />
      <SectionTitle>models</SectionTitle>
      <p className="mb-2 text-2 text-ink-3">Tags are what each model reports. Tasks send text only.</p>
      {lists.data && (
        <div className="mb-2">
          <ModelListNotes lists={lists.data} />
        </div>
      )}
      {(lists.error ?? choices.error) && (
        <p role="alert" className="text-2 text-fail">
          {(lists.error ?? choices.error)!.message}
        </p>
      )}
      {CHOICES.map((c) => (
        <Row
          key={c.key}
          stack
          aside={
            <div className="flex w-full items-center gap-2 sm:w-72">
              <ModelPicker
                label={`${c.label} model`}
                value={choices.data?.[c.key] ?? null}
                onChange={(r) => void choose(c.key, r)}
                lists={lists.data ?? []}
                {...(c.use ? { use: c.use } : {})}
                placeholder={c.key === "default" ? "Choose a model" : "Not set"}
              />
              {c.key !== "default" && choices.data?.[c.key] && (
                <Button variant="quiet" onClick={() => void choose(c.key, null)}>
                  Clear
                </Button>
              )}
            </div>
          }
        >
          <p className="text-3 text-ink">{c.label}</p>
          <p className="text-2 text-ink-3">{c.detail}</p>
          {c.key === "reviewer" && windowUnknown && <p className="text-2 text-ink-2">This reviewer's context size is unknown; long calls will ask.</p>}
          {c.key === "search" && choices.data?.search && <IndexStatus />}
          {errors[c.key] && (
            <p role="alert" className="text-2 text-fail">
              {errors[c.key]}
            </p>
          )}
        </Row>
      ))}
    </>
  );
}
