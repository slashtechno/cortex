// Files: one tree per project and task with a preview beside it (in place of it on narrow screens), uploads and new folders, and Trash.
import { STORED, useStored, writeStored } from "../lib/stored.ts";
import { useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { projectFolder } from "@cortex/shared";
import { FolderPlus, Upload } from "lucide-react";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { ancestors, baseName, filePath } from "../lib/files.ts";
import { useProjects, useTasks } from "../lib/ownership.ts";
import { refresh } from "../lib/queries.ts";
import { addUploads } from "../lib/uploads.ts";
import { Button } from "../components/Form.tsx";
import { SearchButton } from "../components/Shell.tsx";
import { PageHeader, Empty } from "../components/Page.tsx";
import { Segmented } from "../components/Segmented.tsx";
import { useToast } from "../components/Toaster.tsx";
import { FILE_NAME_CHARS, fileError, fileName } from "../components/files/FileActions.tsx";
import { NameDialog } from "../components/NameDialog.tsx";
import { FilePreview } from "../components/files/FilePreview.tsx";
import { FileTree, type Drops } from "../components/files/FileTree.tsx";
import { UploadList } from "../components/files/UploadList.tsx";
import { Trash } from "./Trash.tsx";
import { MiddleTruncate } from "../components/MiddleTruncate.tsx";

const HOME_SHARED = `${projectFolder("home")}/shared`;

export function Files() {
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "trash" ? "trash" : "files";
  const selected = params.get("file");
  const at = params.get("at") ?? undefined;
  // `open` names a folder to show expanded, such as a task's.
  const open = params.get("open");
  const projects = useProjects();
  const tasks = useTasks();
  const toast = useToast();
  const picker = useRef<HTMLInputElement>(null);
  // A link's folder becomes the one uploads go to; otherwise this tab's last one stays.
  useState(() => open && writeStored(STORED.filesFolder, open));
  const [saved, setFolder] = useStored(STORED.filesFolder);
  const folder = saved || HOME_SHARED;
  const [naming, setNaming] = useState(false);
  const initial = useMemo(() => {
    const holding = (path: string) => ancestors(path, projects.data ?? [], tasks.data ?? []);
    return [...(selected ? holding(selected) : []), ...holding(folder), folder];
  }, [selected, folder, projects.data, tasks.data]);
  const select = (file: string | null) => setParams(file ? { file } : {});
  // The open file under its new name, in place of an entry that no longer leads anywhere.
  const moved = (to: string | null) => setParams(to ? { file: to } : {}, { replace: true });
  const where = filePath(folder, projects.data ?? [], tasks.data ?? []);

  const drops: Drops = {
    files: (into, files) => void addUploads(into, files),
    path: (from, into) => {
      const to = `${into}/${baseName(from)}`;
      if (to === from || into === from || into.startsWith(`${from}/`)) return;
      void api.moveFile(from, to).then(
        () => (void refresh("file"), from === selected && moved(to)),
        (e) => toast.add({ title: "Could not move it", description: fileError(e, baseName(from)), type: "error" }),
      );
    },
  };

  return (
    <>
      <PageHeader title="Files">
        <SearchButton />
        <Segmented
          label="Show"
          value={view}
          onChange={(v) => setParams(v === "trash" ? { view: "trash" } : {})}
          options={[
            { value: "files", label: "Files" },
            { value: "trash", label: "Trash" },
          ]}
        />
      </PageHeader>
      {view === "trash" ? (
        <Trash />
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className={cn("flex min-h-0 w-full flex-col lg:w-[26rem] lg:shrink-0 lg:border-r lg:border-rule", selected && "max-lg:hidden")}>
            <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b border-rule px-[var(--gutter)] py-2">
              <MiddleTruncate text={where} className="basis-full font-mono text-1 text-ink-3" />
              <Button size="sm" onClick={() => picker.current?.click()}>
                <Upload size={14} strokeWidth={1.75} aria-hidden /> Upload
              </Button>
              <Button size="sm" onClick={() => setNaming(true)}>
                <FolderPlus size={14} strokeWidth={1.75} aria-hidden /> New folder
              </Button>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                aria-label={`Upload to ${where}`}
                onChange={(e) => {
                  void addUploads(folder, [...(e.target.files ?? [])]);
                  e.target.value = "";
                }}
              />
            </div>
            <UploadList />
            <FileTree
              selected={selected}
              onSelect={select}
              initial={initial}
              folder={folder}
              onFolder={setFolder}
              remember={STORED.filesOpen}
              drops={drops}
              onMoved={(from, to) => {
                if (from === selected) moved(to);
                if (folder === from || folder.startsWith(`${from}/`)) setFolder(to && folder === from ? to : HOME_SHARED);
              }}
            />
          </div>
          {selected ? (
            <FilePreview
              key={`${selected}#${at ?? ""}`}
              path={selected}
              at={at}
              projects={projects.data ?? []}
              tasks={tasks.data ?? []}
              onClose={() => select(null)}
              onMoved={moved}
              onFolder={() => (setFolder(selected), moved(null))}
            />
          ) : (
            <div className="hidden flex-1 lg:flex">
              <Empty title="Choose a file" detail="Its contents show here." />
            </div>
          )}
        </div>
      )}
      {naming && (
        <NameDialog
          onOpenChange={setNaming}
          title="New folder"
          label={`Name, in ${where}`}
          action="Create"
          maxLength={FILE_NAME_CHARS}
          errorOf={fileError}
          onSave={fileName(async (name) => {
            await api.makeFolder(`${folder}/${name}`);
            await refresh("file");
            setFolder(`${folder}/${name}`);
          })}
        />
      )}
    </>
  );
}
