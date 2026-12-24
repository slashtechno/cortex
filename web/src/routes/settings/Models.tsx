// Settings, Models: the model servers, then the default for new tasks, the one for background work, the Auto reviewer and the search model.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ModelChoices, ModelRef } from "@cortex/shared";
import { api, loadError } from "../../lib/api.ts";
import { Button, FormError, Row } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { ModelListNotes, ModelPicker, useModelLists, type ModelUse } from "../../components/ModelPicker.tsx";
import { useToast } from "../../components/Toaster.tsx";
import { Providers } from "./Providers.tsx";

const CHOICES: { key: keyof ModelChoices; label: string; detail: string; use?: ModelUse }[] = [
  { key: "default", label: "Default", detail: "For new tasks, and tasks whose provider is gone." },
  { key: "background", label: "Background", detail: "Titles, compaction and checks for what is new. Unset: uses Default." },
  { key: "reviewer", label: "Reviewer", detail: "A decision model, such as tev1 or clef, decides calls in Auto. Unset: Auto asks.", use: "reviewer" },
  { key: "search", label: "Search", detail: "Finds tasks by meaning. Unset: words only.", use: "search" },
];

/** How far the search model has got, and its last failure. */
function IndexStatus() {
  const index = useQuery({ queryKey: ["searchIndex"], queryFn: api.searchIndex });
  if (!index.data) return null;
  const { done, total, error } = index.data;
  return (
    <>
      <p className="text-2 text-ink-2 tabular-nums">{done < total ? `Indexing ${done} of ${total} messages` : `${total} messages indexed`}</p>
      <FormError error={error} />
    </>
  );
}

export function Models() {
  const qc = useQueryClient();
  const toast = useToast();
  const lists = useModelLists();
  const choices = useQuery({ queryKey: ["choices"], queryFn: api.choices });
  const choose = useMutation({
    mutationFn: ({ key, ref }: { key: keyof ModelChoices; ref: ModelRef | null }) => api.setChoices({ [key]: ref }),
    onSuccess: (next, { key, ref }) => {
      qc.setQueryData(["choices"], next);
      void qc.invalidateQueries({ queryKey: ["setup"] });
      const { label } = CHOICES.find((c) => c.key === key)!;
      toast.add({ title: ref ? `${label} model set to ${ref.model}` : `${label} model cleared` });
    },
  });

  return (
    <>
      <Providers />
      <SectionTitle>Models</SectionTitle>
      {/* Providers above already show each one's error. */}
      {lists.data && (
        <div className="mb-2">
          <ModelListNotes lists={lists.data} errors={false} />
        </div>
      )}
      <FormError error={loadError(lists) ?? loadError(choices)} />
      {CHOICES.map((c) => (
        <Row
          key={c.key}
          stack
          aside={
            <div className="flex w-full items-center gap-2 sm:w-72">
              <ModelPicker
                label={`${c.label} model`}
                value={choices.data?.[c.key] ?? null}
                onChange={(ref) => choose.mutate({ key: c.key, ref })}
                lists={lists.data}
                use={c.use}
                disabled={choose.isPending}
                placeholder={c.key === "default" ? "Choose a model" : "Not set"}
              />
              {c.key !== "default" && choices.data?.[c.key] && (
                <Button variant="quiet" disabled={choose.isPending} onClick={() => choose.mutate({ key: c.key, ref: null })}>
                  Clear
                </Button>
              )}
            </div>
          }
        >
          <p className="text-3 text-ink">{c.label}</p>
          <p className="text-2 text-ink-3">{c.detail}</p>
          {c.key === "search" && choices.data?.search && <IndexStatus />}
          {choose.variables?.key === c.key && <FormError error={choose.error} />}
        </Row>
      ))}
    </>
  );
}
