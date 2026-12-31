// Files go as they are, not as JSON, so they do not use the client in api.ts.

export const fileUrl = (box: string, path: string, download = false) =>
  `/api/boxes/${box}/file?${new URLSearchParams({ path, ...(download && { download: "" }) })}`;

/** The file was changed by somebody else after it was opened. */
export class Changed extends Error {}

/**
 * Writes a file. It replaces what is there, unless it has to be new, or opened gives the time of the version it
 * was made from and there is a newer one.
 */
export async function putFile(
  box: string,
  path: string,
  content: Blob | string,
  only: { new?: "" } | { opened?: string } = {},
): Promise<{ path: string; modified: number }> {
  const response = await fetch(`/api/boxes/${box}/file?${new URLSearchParams({ path, ...only })}`, {
    method: "PUT",
    body: content,
  });
  const answer = await response.json();
  if (response.status === 409) throw new Changed(answer.error);
  if (!response.ok) throw new Error(answer.error);
  return answer;
}
