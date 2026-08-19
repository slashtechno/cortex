import { Card, CardContent } from "./ui/card.tsx";
import { Button } from "./ui/button.tsx";
import { Textarea } from "./ui/textarea.tsx";

export function SkillFilesPanel({
  name,
  files,
  draftFiles,
  editing,
  editable,
  error,
  onEdit,
  onSave,
  onCancel,
  onClose,
  onChangeFile,
}: {
  name: string;
  files: Record<string, string>;
  draftFiles: Record<string, string>;
  editing: boolean;
  editable: boolean;
  error: string | null;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
  onClose: () => void;
  onChangeFile: (path: string, content: string) => void;
}) {
  const shown = editing ? draftFiles : files;

  return (
    <Card className="mt-4">
      <CardContent className="pt-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-semibold">{name}</h3>
          <div className="flex gap-2">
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
        {error && <p className="mb-2 text-xs text-destructive">{error}</p>}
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
