// Settings, Providers: the model servers, each with its model count or the error it answered with.
import { useState } from "react";
import { count } from "../../lib/format.ts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { ProviderSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Button, Dialog, IconButton, Row, FormError } from "../../components/Form.tsx";
import { Empty, Loading, SectionTitle } from "../../components/Page.tsx";
import { KIND_LABEL, ProviderForm } from "../../components/ProviderForm.tsx";
import { useModelLists } from "../../components/ModelPicker.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { useToast } from "../../components/Toaster.tsx";

export function Providers() {
  const qc = useQueryClient();
  const toast = useToast();
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const lists = useModelLists();
  const [editing, setEditing] = useState<ProviderSummary | "new" | null>(null);
  const [removing, setRemoving] = useState<ProviderSummary | null>(null);
  const refresh = () => Promise.all(["providers", "models", "choices", "setup"].map((k) => qc.invalidateQueries({ queryKey: [k] })));

  return (
    <>
      <SectionTitle
        aside={
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> Add provider
          </Button>
        }
      >
        Providers
      </SectionTitle>
      <FormError error={providers.error} />
      {providers.isPending && <Loading />}
      {providers.data?.length === 0 && <Empty title="No providers" detail="Add Ollama, Ollama Cloud or another server to run tasks." />}
      {providers.data?.map((p) => {
        const list = lists.data?.find((l) => l.providerId === p.id);
        return (
          <Row
            key={p.id}
            aside={
              <>
                <IconButton icon={Pencil} label={`Edit ${p.name}`} onClick={() => setEditing(p)} />
                <IconButton icon={Trash2} label={`Remove ${p.name}`} className="text-fail" onClick={() => setRemoving(p)} />
              </>
            }
          >
            <p className="text-3 text-ink">
              {p.name} <span className="ml-1 font-mono text-1 text-ink-3">{KIND_LABEL[p.kind]}</span>
            </p>
            <p className="font-mono text-1 break-all text-ink-3">{p.url}</p>
            <p className="mt-0.5 text-2">
              {!list ? (
                <span className="text-ink-3">Checking</span>
              ) : list.error ? (
                <span className="text-fail">{list.error}</span>
              ) : (
                <span className="text-ink-2">{count(list.models.length, "model")}</span>
              )}
              {p.kind === "ollama" && (
                <span className="ml-2 font-mono text-1 text-ink-3">
                  {p.options.numCtx ? `ctx ${p.options.numCtx} · ` : ""}keep {p.options.keepAlive}
                </span>
              )}
            </p>
          </Row>
        );
      })}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} title={editing === "new" ? "Add a provider" : `Edit ${editing ? editing.name : ""}`}>
        {editing && (
          <ProviderForm
            initial={editing === "new" ? undefined : editing}
            onCancel={() => setEditing(null)}
            onSaved={async (r) => {
              setEditing(null);
              await refresh();
              // The row shows the reason.
              toast.add(r.models.error ? { title: `${r.provider.name} saved, but it did not answer`, type: "error" } : { title: `${r.provider.name} saved` });
            }}
          />
        )}
      </Dialog>
      {removing && (
        <Confirm
          open
          onOpenChange={(o) => !o && setRemoving(null)}
          title="Remove provider"
          path={`${removing.name} · ${removing.url}`}
          detail="Tasks on its models switch to the default model. Its key is deleted."
          action="Remove"
          onConfirm={async () => {
            await api.deleteProvider(removing.id);
            await refresh();
          }}
        />
      )}
    </>
  );
}
