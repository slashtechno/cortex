export const DEFAULT_HEADER = "Authorization";

interface SecretHeaderFields {
  secrets?: string[];
  secretHeaders?: Record<string, string>;
}

export interface SecretHeaderUpdate {
  secrets: string[];
  secretHeaders: Record<string, string>;
}

// The default header is stored implicitly: it has no entry in `secretHeaders`.
function withHeader(headers: Record<string, string>, secretName: string, headerName: string) {
  const next = { ...headers };
  const header = headerName.trim() || DEFAULT_HEADER;
  if (header === DEFAULT_HEADER) delete next[secretName];
  else next[secretName] = header;
  return next;
}

/** Adds a (header, secret) row; null when the secret name is blank. */
export function addSecretRow(s: SecretHeaderFields, headerName: string, secretName: string): SecretHeaderUpdate | null {
  const name = secretName.trim();
  if (!name) return null;
  return {
    secrets: Array.from(new Set([...(s.secrets ?? []), name])),
    secretHeaders: withHeader(s.secretHeaders ?? {}, name, headerName),
  };
}

export function renameSecretHeader(s: SecretHeaderFields, secretName: string, headerName: string) {
  return { secretHeaders: withHeader(s.secretHeaders ?? {}, secretName, headerName) };
}

export function removeSecretRow(s: SecretHeaderFields, secretName: string): SecretHeaderUpdate {
  const secretHeaders = { ...(s.secretHeaders ?? {}) };
  delete secretHeaders[secretName];
  return { secrets: (s.secrets ?? []).filter((n) => n !== secretName), secretHeaders };
}
