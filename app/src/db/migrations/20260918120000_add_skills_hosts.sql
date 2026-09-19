-- migrate:up

-- Companion to required_secrets/optional_secrets: the skill author's own declared list of hosts
-- their code talks to (SkillModule.REQUIRES.hosts, registry.ts). Recorded at approval time same
-- as the secrets columns; displayed on the review card, not enforced (see
-- plans/2026-09-18_post_refactor.md's Worker-isolation phase for real enforcement).
ALTER TABLE skills ADD COLUMN hosts TEXT NOT NULL DEFAULT '[]';

-- migrate:down
ALTER TABLE skills DROP COLUMN hosts;
