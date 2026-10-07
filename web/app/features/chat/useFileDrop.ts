import type { ClipboardEvent } from "react";
import { useDropzone } from "react-dropzone";

/** Drag-and-drop over a container plus paste into an input; both hand the files to `onFiles`. */
export function useFileDrop(onFiles: (files: File[]) => void, enabled: boolean) {
  const { getRootProps, isDragActive } = useDropzone({
    onDrop: onFiles,
    disabled: !enabled,
    noClick: true,
    noKeyboard: true,
    noPaste: true, // the library attaches on any file paste, even one that also carries text
  });

  // Pasted text goes through untouched; only a files-only clipboard (screenshot, copied file) is attached.
  function onPaste(e: ClipboardEvent) {
    if (!enabled || e.clipboardData.files.length === 0 || e.clipboardData.types.includes("text/plain")) return;
    e.preventDefault();
    onFiles(Array.from(e.clipboardData.files));
  }

  return { getRootProps, isDragActive, onPaste };
}
