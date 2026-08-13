// Separate file, separate call site from modes.ts on purpose: integrity/
// approval-status checking happens at skill LOAD time ("does this tool exist
// at all") — modes.ts's capability gating happens at INVOKE time ("may it
// run now"). The two layers compose; neither imports logic from the other
// beyond the shared `capability` tag on a tool definition. Real
// implementation lands in Phase 6 alongside the skill registry — this stub
// exists now only so the call site/import shape is settled.

export interface SkillIntegrityResult {
  ok: boolean;
  reason?: string;
}

export async function checkSkillIntegrity(_skillName: string): Promise<SkillIntegrityResult> {
  throw new Error("checkSkillIntegrity: not implemented until Phase 6 (skill engine)");
}
