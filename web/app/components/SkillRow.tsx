import { TR, TD } from "./ui/table.tsx";
import { Button } from "./ui/button.tsx";
import { Badge } from "./ui/badge.tsx";
import { SecretField } from "./SecretField.tsx";
import { STATUS_VARIANT } from "../lib/statusVariant.ts";

interface SkillEntry {
  name: string;
  status: string;
  requiredSecrets: string[];
  optionalSecrets: string[];
  proposedAt: string;
  approvedAt: string | null;
  integrityOk: boolean | null;
}

export function SkillRow({
  skill,
  vaultKeys,
  onSecretSaved,
  onViewFiles,
  onApprove,
  onReject,
  onDeactivate,
  onReactivate,
  onDelete,
}: {
  skill: SkillEntry;
  vaultKeys: string[];
  onSecretSaved: () => void;
  onViewFiles: () => void;
  onApprove: () => void;
  onReject: () => void;
  onDeactivate: () => void;
  onReactivate: () => void;
  onDelete: () => void;
}) {
  return (
    <TR>
      <TD className="font-medium">{skill.name}</TD>
      <TD>
        <div className="flex flex-wrap items-center gap-1">
          <Badge variant={STATUS_VARIANT[skill.status] ?? "default"}>{skill.status}</Badge>
          {skill.integrityOk === false && (
            <Badge
              variant="danger"
              title="This skill's files no longer match what was approved, so it's refused at load time and its tools are missing from every session, even though it still shows as approved."
            >
              won't load
            </Badge>
          )}
        </div>
      </TD>
      <TD>
        {skill.requiredSecrets.length === 0 && skill.optionalSecrets.length === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <div className="flex flex-col gap-1">
            {skill.requiredSecrets.map((secretName) => (
              <SecretField
                key={secretName}
                name={secretName}
                set={vaultKeys.includes(secretName)}
                onSaved={onSecretSaved}
              />
            ))}
            {skill.optionalSecrets.map((secretName) => (
              <SecretField
                key={secretName}
                name={secretName}
                set={vaultKeys.includes(secretName)}
                optional
                onSaved={onSecretSaved}
              />
            ))}
          </div>
        )}
      </TD>
      <TD>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onViewFiles}>
            View files
          </Button>
          {skill.status === "proposed" && (
            <>
              <Button size="sm" onClick={onApprove}>
                Approve
              </Button>
              <Button size="sm" variant="outline-destructive" onClick={onReject}>
                Reject
              </Button>
            </>
          )}
          {skill.status === "approved" && (
            <>
              {skill.integrityOk === false && (
                <Button size="sm" onClick={onViewFiles} title="Review the current files, then approve them.">
                  Repair
                </Button>
              )}
              <Button size="sm" variant="outline-destructive" onClick={onDeactivate}>
                Deactivate
              </Button>
            </>
          )}
          {skill.status === "deactivated" && (
            <>
              <Button size="sm" onClick={onReactivate}>
                Reactivate
              </Button>
              <Button size="sm" variant="outline-destructive" onClick={onDelete}>
                Delete
              </Button>
            </>
          )}
        </div>
      </TD>
    </TR>
  );
}
