import { Card, CardContent } from "./ui/card.tsx";
import { Button } from "./ui/button.tsx";
import { Textarea } from "./ui/textarea.tsx";

export function SkillFilesPanel({
  name,
  files,
  draftFiles,
  editing,
  editable,
  // Set when this skill is approved but failing its integrity check (list.ts's integrityOk),
  // so these ARE the files a repair would re-approve — never auto-trusted, always reviewed here
  // first (there's no stored copy of the last-approved content to diff against, so full file
  // content is the review, not a diff).
  repairable,
  error,
  hosts,
  redFlags,
  onEdit,
  onSave,
  onCancel,
  onClose,
  onChangeFile,
  onRepair,
}: {
  name: string;
  files: Record<string, string>;
  draftFiles: Record<string, string>;
  editing: boolean;
  editable: boolean;
  repairable?: boolean;
  error: string | null;
  // Declared hosts (REQUIRES.hosts) and static-scan warnings for the raw source shown below —
  // a claim by the skill's author and a best-effort heuristic, neither one enforced (see
  // app/src/skills/staticRedFlags.ts).
  hosts: string[];
  redFlags: { pattern: string; message: string }[];
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
  onClose: () => void;
  onChangeFile: (path: string, content: string) => void;
  onRepair?: () => void;
}) {
  const shown = editing ? draftFiles : files;

  return (
    <Card className="mt-4">
      <CardContent className="pt-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-semibold">{name}</h3>
          <div className="flex gap-2">
            {repairable && !editing && (
              <Button size="sm" onClick={onRepair} title="Re-approves exactly the file content shown below.">
                Approve these files
              </Button>
            )}
            {editable && !editing && (
              <Button size="sm" variant="outline" onClick={onEdit}>
                Edit
              </Button>
            )}
            {editing && (
              <>
                <Button size="sm" onClick={onSave}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={onCancel}>
                  Cancel
                </Button>
              </>
            )}
            <Button size="sm" variant="ghost" onClick={onClose}>
              close
            </Button>
          </div>
        </div>
        {repairable && (
          <p className="mb-2 text-xs text-warning">
            These on-disk files no longer match what was approved — this skill isn't loading.
            Review them below, then approve to re-trust this exact content.
          </p>
        )}
        {error && <p className="mb-2 text-xs text-destructive">{error}</p>}
        <p className="mb-2 text-xs text-muted-foreground">
          {hosts.length > 0 ? (
            <>
              declares access to:{" "}
              {hosts.map((h) => (
                <code key={h} className="mr-1 text-foreground">
                  {h}
                </code>
              ))}
            </>
          ) : (
            "declares no external hosts"
          )}
        </p>
        {redFlags.length > 0 && (
          <div className="mb-3 rounded-md border border-warning/40 bg-warning/10 p-2">
            {redFlags.map((f, i) => (
              <p key={i} className="text-xs text-warning">
                {f.message}
              </p>
            ))}
          </div>
        )}
        {Object.entries(shown).map(([path, content]) => (
          <div key={path} className="mb-3">
            <div className="mb-1 text-xs font-semibold text-muted-foreground">{path}</div>
            {editing ? (
              <Textarea
                value={draftFiles[path]}
                onChange={(e) => onChangeFile(path, e.target.value)}
                rows={Math.min(20, content.split("\n").length + 2)}
                className="max-h-none min-h-32 resize-y bg-muted font-mono text-xs"
              />
            ) : (
              <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs">{content}</pre>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
