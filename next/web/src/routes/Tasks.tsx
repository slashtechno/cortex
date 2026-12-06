// Tasks on a narrow screen: start one, and every project's tasks below. Wide screens show the same list in the rail.
import { PageHeader } from "../components/Page.tsx";
import { ProjectTree } from "../components/ProjectTree.tsx";
import { StartTask } from "../components/StartTask.tsx";

export function Tasks() {
  return (
    <div className="flex flex-col">
      <PageHeader title="Tasks" />
      <div className="mx-auto w-full max-w-[calc(var(--measure)+2*var(--gutter))] px-[var(--gutter)] pt-6">
        <StartTask />
        <ProjectTree className="mt-8 border-t border-rule pt-2 pb-6" />
      </div>
    </div>
  );
}
