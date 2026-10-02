// join() does not sandbox ".." segments, so validate a skill name before joining it onto a skills directory.
const SAFE_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,63})$/;

export function assertSafeSkillName(name: string): string {
  if (!SAFE_NAME_RE.test(name)) {
    throw new Error(`Invalid skill name: ${JSON.stringify(name)}`);
  }
  return name;
}
