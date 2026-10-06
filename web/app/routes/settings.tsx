import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Separator } from "../components/ui/separator.tsx";
import { ProvidersSection } from "../features/settings/ProvidersSection.tsx";
import { DefaultModelSection, ClassifierSection } from "../features/settings/ModelSections.tsx";
import { CompactionSection, AutoContinueSection, CrossSessionSection } from "../features/settings/RunBehaviorSections.tsx";
import { IdentitySection } from "../features/settings/IdentitySection.tsx";
import { NotificationsSection } from "../features/settings/NotificationsSection.tsx";
import { MemorySection, SystemPromptSection } from "../features/settings/PromptSections.tsx";
import { SandboxSection } from "../features/settings/SandboxSection.tsx";
import { PasswordSection } from "../features/settings/security/PasswordSection.tsx";
import { TotpSection } from "../features/settings/security/TotpSection.tsx";

export default function Settings() {
  return (
    <PageShell>
      <PageTitle>Settings</PageTitle>

      <div className="flex flex-col gap-6">
        <ProvidersSection />
        <Separator />
        <DefaultModelSection />
        <Separator />
        <ClassifierSection />
        <Separator />
        <CompactionSection />
        <AutoContinueSection />
        <Separator />
        <NotificationsSection />
        <Separator />
        <IdentitySection />
        <Separator />
        <MemorySection />
        <Separator />
        <SystemPromptSection />
        <Separator />
        <SandboxSection />
        <Separator />
        <CrossSessionSection />
        <Separator />
        <PasswordSection />
        <Separator />
        <TotpSection />
      </div>
    </PageShell>
  );
}
