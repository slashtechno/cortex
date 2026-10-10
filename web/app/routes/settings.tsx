import { useSearchParams } from "react-router";
import { PageShell, PageHeader } from "../components/PageShell.tsx";
import { FormSection } from "../components/FormSection.tsx";
import { cn } from "../lib/cn.ts";
import { ProvidersSection } from "../features/settings/ProvidersSection.tsx";
import { DefaultModelSection } from "../features/settings/ModelSections.tsx";
import { ApprovalSection } from "../features/settings/ApprovalSection.tsx";
import { CompactionSection } from "../features/settings/RunBehaviorSections.tsx";
import { IdentitySection } from "../features/settings/IdentitySection.tsx";
import { NotificationsSection } from "../features/settings/NotificationsSection.tsx";
import { PushSection } from "../features/settings/PushSection.tsx";
import { SystemPromptSection } from "../features/settings/PromptSections.tsx";
import { WorkspaceFiles } from "../features/settings/WorkspaceFiles.tsx";
import { SkillsListSection } from "../features/settings/SkillsListSection.tsx";
import { PasswordSection } from "../features/settings/security/PasswordSection.tsx";
import { TotpSection } from "../features/settings/security/TotpSection.tsx";

const TABS = [
  { id: "models", label: "Models" },
  { id: "agent", label: "Agent" },
  { id: "workspace", label: "Memory and skills" },
  { id: "security", label: "Security" },
  { id: "look", label: "Look" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export default function Settings() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const tab: TabId = TABS.some((t) => t.id === requested) ? (requested as TabId) : "models";

  return (
    <PageShell size="form">
      <PageHeader title="Settings" />

      {/* Scrolls sideways inside itself on a phone, never the page. */}
      <div role="tablist" aria-label="Settings sections" className="-mx-4 flex gap-1 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`settings-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="settings-panel"
            onClick={() => setParams(t.id === "models" ? {} : { tab: t.id }, { replace: true })}
            className={cn(
              "focus-ring -mb-px shrink-0 border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
              tab === t.id ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${tab}`} className="grid gap-8">
        {tab === "models" && (
          <>
            <ProvidersSection />
            <DefaultModelSection />
            <ApprovalSection />
          </>
        )}
        {tab === "agent" && (
          <>
            <IdentitySection />
            <CompactionSection />
            <NotificationsSection />
            <PushSection />
            <SystemPromptSection />
          </>
        )}
        {tab === "workspace" && (
          <>
            <WorkspaceFiles
              scope="memory"
              title="Memory"
              description="Markdown files the agent reads at the start of a task and writes durable facts to. The same files are in the workspace under memory/."
              newFileHint="Add a file such as memory.md, or let the agent write one."
            />
            <SkillsListSection />
            <WorkspaceFiles
              scope="skills"
              title="Skill files"
              description="Each skill is a folder with a SKILL.md and any scripts it runs."
              newFileHint="Add a folder and SKILL.md, for example my-skill/SKILL.md."
            />
          </>
        )}
        {tab === "security" && (
          <>
            <PasswordSection />
            <TotpSection />
          </>
        )}
        {tab === "look" && (
          <FormSection
            title="Change the look"
            description="Colors, type, radius and motion are tokens at the top of web/app/app.css. Edit the values there and rebuild the web image. Light and dark follow your system; the theme toggle in the navigation overrides it."
          >
            <p className="max-w-prose text-sm text-muted-foreground">
              The accent is a single <code>--primary</code> value, and status colors are <code>--success</code>, <code>--warning</code> and{" "}
              <code>--running</code>.
            </p>
          </FormSection>
        )}
      </div>
    </PageShell>
  );
}
