// Files: one tree per project and task with a preview beside it (in place of it on narrow screens), uploads and new folders, and Trash.
import { lineNumber } from "../lib/panel.ts";
import { STORED, useStored, writeStored } from "../lib/stored.ts";
import { useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { FolderPlus, Upload } from "lucide-react";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { ancestors, baseName, filePath } from "../lib/files.ts";
import { useProjects, useTasks } from "../lib/ownership.ts";
import { useUploads } from "../lib/uploads.ts";
import { Button } from "../components/Form.tsx";
import { SearchButton } from "../components/Shell.tsx";
import { PageHeader, Tabs, Empty } from "../components/Page.tsx";
import { useToast } from "../components/Toaster.tsx";
import { FILE_NAME_CHARS, fileError, fileName, useFilesChanged } from "../components/files/FileActions.tsx";
import { NameDialog } from "../components/NameDialog.tsx";
import { FilePreview } from "../components/files/FilePreview.tsx";
import { FileTree, type Drops } from "../components/files/FileTree.tsx";
import { UploadList } from "../components/files/UploadList.tsx";
import { Trash } from "./Trash.tsx";
import { MiddleTruncate } from "../components/MiddleTruncate.tsx";

const HOME_SHARED = "projects/home/shared";

export function Files() {
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "trash" ? "trash" : "files";
  const selected = params.get("file");
  const line = lineNumber(params.get("line"));
  // `open` names a folder to show expanded, such as a task's.
  const open = params.get("open");
  const projects = useProjects();
  const tasks = useTasks();
  const toast = useToast();
  const changed = useFilesChanged();
  const uploads = useUploads();
  const picker = useRef<HTMLInputElement>(null);
  // A link's folder becomes the one uploads go to; otherwise this tab's last one stays.
  useState(() => open && writeStored(STORED.filesFolder, open));
  const [saved, setFolder] = useStored(STORED.filesFolder);
  const folder = saved || HOME_SHARED;
  const [naming, setNaming] = useState(false);
  const initial = useMemo(() => [...(selected ? ancestors(selected) : []), ...ancestors(folder), folder], [selected, folder]);
  const select = (file: string | null) => setParams(file ? { file } : {});
  const where = filePath(folder, projects.data ?? [], tasks.data ?? []);

  const drops: Drops = {
    files: (into, files) => void uploads.add(into, files),
    path: (from, into) => {
      const to = `${into}/${baseName(from)}`;
      if (to === from || into === from || into.startsWith(`${from}/`)) return;
      void api.moveFile(from, to).then(
        () => (changed(), from === selected && select(to)),
        (e) => toast.add({ title: "Could not move it", description: fileError(e, baseName(from)), type: "error" }),
      );
    },
  };

  return (
    <div className="flex h-dvh flex-col max-md:h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]">
      <PageHeader title="Files">
        <SearchButton />
        <Tabs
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
            <div className="flex flex-wrap items-center gap-2 border-b border-rule px-3 py-2">
              <MiddleTruncate text={where} className="flex-1 basis-32 font-mono text-1 text-ink-3" />
              <Button onClick={() => picker.current?.click()} className="h-8 px-2.5 text-2">
                <Upload size={14} strokeWidth={1.75} aria-hidden /> Upload
              </Button>
              <Button onClick={() => setNaming(true)} className="h-8 px-2.5 text-2">
                <FolderPlus size={14} strokeWidth={1.75} aria-hidden /> New folder
              </Button>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                aria-label={`Upload to ${where}`}
                onChange={(e) => {
                  void uploads.add(folder, [...(e.target.files ?? [])]);
                  e.target.value = "";
                }}
              />
            </div>
            <UploadList uploads={uploads} />
            <FileTree
              selected={selected}
              onSelect={select}
              initial={initial}
              folder={folder}
              onFolder={setFolder}
              remember={STORED.filesOpen}
              drops={drops}
              onMoved={(from, to) => {
                if (from === selected) select(to);
                if (folder === from || folder.startsWith(`${from}/`)) setFolder(to && folder === from ? to : HOME_SHARED);
              }}
            />
          </div>
          {selected ? (
            <FilePreview
              key={`${selected}:${line ?? ""}`}
              path={selected}
              {...(line ? { line } : {})}
              projects={projects.data ?? []}
              tasks={tasks.data ?? []}
              onClose={() => select(null)}
              onMoved={select}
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
          open
          onOpenChange={setNaming}
          title="New folder"
          label={`Name, in ${where}`}
          action="Create"
          maxLength={FILE_NAME_CHARS}
          errorOf={fileError}
          onSave={fileName(async (name) => {
            await api.makeFolder(`${folder}/${name}`);
            await changed();
            setFolder(`${folder}/${name}`);
          })}
        />
      )}
    </div>
  );
}
