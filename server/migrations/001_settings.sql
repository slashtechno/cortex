-- Things there is only one of, such as the pouch server in use. Each value is JSON.
CREATE TABLE settings (
    name  TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
