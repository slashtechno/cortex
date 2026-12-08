// Settings pages that stack related sections: memory with skills, rules with secrets, account with notifications, storage with about.
import { Navigate, useSearchParams } from "react-router";
import { SectionTitle } from "../../components/Page.tsx";
import { About } from "./About.tsx";
import { Account } from "./Account.tsx";
import { Memory } from "./Memory.tsx";
import { Notifications } from "./Notifications.tsx";
import { TimeZone } from "./TimeZone.tsx";
import { Rules } from "./Rules.tsx";
import { Secrets } from "./Secrets.tsx";
import { SkillEditor, Skills } from "./Skills.tsx";
import { Storage } from "./Storage.tsx";

export function MemoryAndSkills() {
  return (
    <>
      <SectionTitle>memory</SectionTitle>
      <Memory />
      <Skills />
    </>
  );
}

/** /settings/skills: a new skill's editor, or the list on Memory & skills. */
export function NewSkill() {
  return useSearchParams()[0].has("new") ? <SkillEditor /> : <Navigate to="/settings/memory" replace />;
}

export function Permissions() {
  return (
    <>
      <Rules />
      <Secrets />
    </>
  );
}

export function AccountPage() {
  return (
    <>
      <Account />
      <Notifications />
      <TimeZone />
    </>
  );
}

export function System() {
  return (
    <>
      <SectionTitle>storage</SectionTitle>
      <Storage />
      <SectionTitle>about</SectionTitle>
      <About />
    </>
  );
}
