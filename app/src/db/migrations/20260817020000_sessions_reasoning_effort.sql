-- migrate:up

-- Per-session reasoning effort passed to the model call (run/loop.ts's streamText). Nullable, no
-- default: null means "don't send a reasoning-effort option," not "off" (a model's own default
-- behavior when the option is omitted isn't necessarily "off").
ALTER TABLE sessions ADD COLUMN reasoning_effort TEXT;

-- migrate:down
