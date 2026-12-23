// Settings pages that stack related sections: memory with skills, rules with environment variables, and the time zone with the version and health.
import { Navigate, useSearchParams } from "react-router";
import { SectionTitle } from "../../components/Page.tsx";
import { About } from "./About.tsx";
import { Memory } from "./Memory.tsx";
import { TimeZone } from "./TimeZone.tsx";
import { Rules } from "./Rules.tsx";
import { SkillEditor, Skills } from "./Skills.tsx";
import { Variables } from "./Variables.tsx";

export function MemoryAndSkills() {
  return (
    <>
      <SectionTitle>Memory</SectionTitle>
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
      <Variables />
    </>
  );
}

export function General() {
  return (
    <>
      <TimeZone />
      <About />
    </>
  );
}
