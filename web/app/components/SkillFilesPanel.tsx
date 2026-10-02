import { Card, CardContent } from "./ui/card.tsx";
import { Button } from "./ui/button.tsx";
import { Textarea } from "./ui/textarea.tsx";
import { CodeBlock } from "./CodeBlock.tsx";
import { Notice } from "./Notice.tsx";
import { WarningBanner } from "./WarningBanner.tsx";

export function SkillFilesPanel({
  name,
  files,
  draftFiles,
  editing,
  editable,
  // Approved but failing its integrity check: these are the files a repair would re-approve, so
  // the full content is shown for review.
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
  // Declared hosts and static-scan warnings: the author's claim and a best-effort heuristic, neither enforced.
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
          <Notice variant="warning" className="mb-2">
            These on-disk files no longer match what was approved — this skill isn't loading.
            Review them below, then approve to re-trust this exact content.
          </Notice>
        )}
        <Notice className="mb-2">{error}</Notice>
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
          <WarningBanner variant="card" className="mb-3 p-2">
            {redFlags.map((f, i) => (
              <Notice key={i} variant="warning">
                {f.message}
              </Notice>
            ))}
          </WarningBanner>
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
              <CodeBlock variant="source">{content}</CodeBlock>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
