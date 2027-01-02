-- One word for what a session does, in place of two numbers. Kept through a crash, so the work is carried on.
ALTER TABLE sessions ADD COLUMN state TEXT NOT NULL DEFAULT 'idle'
    CHECK (state IN ('idle', 'working', 'background', 'open')); -- see sessions/store.ts
UPDATE sessions SET state = CASE
    WHEN working = 1 THEN 'working'
    WHEN working = 2 THEN 'background'
    WHEN open = 1 THEN 'open'
    ELSE 'idle' END;
ALTER TABLE sessions DROP COLUMN working;
ALTER TABLE sessions DROP COLUMN open;
