import { resolve } from "node:path";
import { dataPath, repoPath } from "../config/paths.ts";

export const PROPOSED_DIR = dataPath("skills-proposed");
export const ACTIVE_DIR = dataPath("skills");

// Skill code reaches app/src by "../../../app/src", so a skill directory must sit two levels under the repo root.
if (resolve(ACTIVE_DIR, "../..") !== repoPath()) {
  console.warn(
    `CORTEX_DATA_DIR is not directly under the repo root (${repoPath()}), so approved skills cannot import app/src and will fail to load.`
  );
}
