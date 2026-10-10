-- migrate:up

-- One row per browser that turned on push notifications.
CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- migrate:down
DROP TABLE push_subscriptions;
