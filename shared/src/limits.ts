import prettyBytes from "pretty-bytes";

// Largest single file the app accepts as an upload. Bun buffers a transfer in `app` memory, so this stays well under the container's RAM.
export const MAX_UPLOAD_BYTES = 500_000_000;

export const formatBytes = (bytes: number): string => prettyBytes(bytes);
