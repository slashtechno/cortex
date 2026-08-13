// Every skill-directory operation (propose/approve/reject/read/load) joins a
// caller- or DB-supplied `name` onto a base directory with node:path's join,
// which does NOT sandbox ".." segments. A name like "../../etc" or one
// containing a "/" resolves outside the skills directory entirely, letting
// an unsanitized name read, overwrite, or recursively delete arbitrary paths
// on disk. Skill names are otherwise unconstrained user input (route params,
// agent-proposed names), so validate at every call site that joins one.
const SAFE_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,63})$/;

export function assertSafeSkillName(name: string): string {
  if (!SAFE_NAME_RE.test(name)) {
    throw new Error(`Invalid skill name: ${JSON.stringify(name)}`);
  }
  return name;
}
