// Settings pages that stack related sections: memories with skills, rules with environment variables, and the time zone with the version and health.
import { useSearchParams } from "react-router";
import { About } from "./About.tsx";
import { Memories } from "./Memories.tsx";
import { TimeZone } from "./TimeZone.tsx";
import { Rules } from "./Rules.tsx";
import { SkillEditor, Skills } from "./Skills.tsx";
import { Variables } from "./Variables.tsx";

/** `?new`: a new skill's editor in place of the lists. */
export function MemoriesAndSkills() {
  if (useSearchParams()[0].has("new")) return <SkillEditor />;
  return (
    <>
      <Memories />
      <Skills />
    </>
  );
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
