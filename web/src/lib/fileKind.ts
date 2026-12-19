// What a file is, from its name: which preview shows it and which icon stands for it, in one table.
import { File, FileArchive, FileAudio, FileCode, FileImage, FileSpreadsheet, FileText, FileVideo, type LucideIcon } from "lucide-react";

export type FileKind = "image" | "video" | "audio" | "pdf" | "markdown" | "html" | "table" | "sheet" | "docx" | "code" | "text" | "archive" | "other";

const BY_EXT: Record<string, FileKind> = {};
const add = (kind: FileKind, exts: string) => {
  for (const e of exts.split(" ")) BY_EXT[e] = kind;
};
add("image", "png jpg jpeg gif webp avif bmp ico svg");
add("video", "mp4 webm mov m4v ogv");
add("audio", "mp3 wav ogg oga m4a aac flac opus");
add("pdf", "pdf");
add("markdown", "md markdown mdx");
add("html", "html htm");
add("table", "csv tsv");
add("sheet", "xlsx");
add("docx", "docx");
add("archive", "zip tar gz tgz bz2 xz 7z rar");
add("text", "txt log text env ini cfg conf");
add(
  "code",
  "ts tsx js jsx mjs cjs json jsonc json5 py rb go rs java kt swift c h cc cpp hpp cs php sh bash zsh fish ps1 sql css scss less vue svelte astro yaml yml toml xml lua r dart ex exs erl hs ml scala clj nix tf dockerfile makefile gradle graphql proto diff patch",
);

const NAMES: Record<string, FileKind> = { dockerfile: "code", makefile: "code", ".gitignore": "text", ".env": "text" };

export const extension = (name: string) => {
  const base = name.split("/").at(-1)!.toLowerCase();
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1) : "";
};

export function fileKind(name: string): FileKind {
  const base = name.split("/").at(-1)!.toLowerCase();
  return NAMES[base] ?? BY_EXT[extension(base)] ?? "other";
}

const ICON: Record<FileKind, LucideIcon> = {
  image: FileImage,
  video: FileVideo,
  audio: FileAudio,
  pdf: FileText,
  markdown: FileText,
  html: FileCode,
  table: FileSpreadsheet,
  sheet: FileSpreadsheet,
  docx: FileText,
  code: FileCode,
  text: FileText,
  archive: FileArchive,
  other: File,
};

export const fileIcon = (name: string): LucideIcon => ICON[fileKind(name)];

/** Kinds read from bytes in the browser rather than from core's text preview. */
export const fromBytes = (k: FileKind) => k === "image" || k === "video" || k === "audio" || k === "pdf" || k === "sheet" || k === "docx";
