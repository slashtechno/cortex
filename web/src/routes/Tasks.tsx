// Tasks on a narrow screen: every project's tasks, with Activity as the second tab. Wide screens show the same list in the rail.
import { Link, useNavigate } from "react-router";
import { SquarePen } from "lucide-react";
import { PageHeader, Tabs } from "../components/Page.tsx";
import { ProjectTree } from "../components/ProjectTree.tsx";
import { newTaskLink } from "../lib/nav.ts";

/** Tasks and Activity as two tabs of one destination, on narrow screens only. */
export function TasksTabs({ value }: { value: "tasks" | "activity" }) {
  const navigate = useNavigate();
  return (
    <div className="md:hidden">
      <Tabs
        value={value}
        onChange={(v) => navigate(v === "tasks" ? "/tasks" : "/activity")}
        options={[
          { value: "tasks", label: "Tasks" },
          { value: "activity", label: "Activity" },
        ]}
      />
    </div>
  );
}

export function Tasks() {
  return (
    <div className="flex flex-col">
      <PageHeader title="Tasks">
        <TasksTabs value="tasks" />
        <Link {...newTaskLink()} aria-label="New task" className="press inline-flex size-9 items-center justify-center rounded-1 border border-rule-strong bg-raised text-ink">
          <SquarePen size={16} strokeWidth={1.75} aria-hidden />
        </Link>
      </PageHeader>
      <div className="mx-auto w-full max-w-[calc(var(--measure)+2*var(--gutter))] px-[var(--gutter)] pt-2">
        <ProjectTree className="pb-6" />
      </div>
    </div>
  );
}
