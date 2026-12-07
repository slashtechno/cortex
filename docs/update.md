# Update and roll back

## Update

In the checkout:

```sh
git pull && docker compose up --build -d --wait --remove-orphans
```

With a published image, change the version in `CORTEX_IMAGE`, then `docker compose pull && docker compose up -d --wait --remove-orphans`. On a platform, deploy the new tag.

Keep your `.env`; it is not replaced. `--remove-orphans` removes containers a version no longer has, such as the `gateway` of earlier versions.

From 0.9, `CORTEX_URL` replaces `CORTEX_COOKIE_SECURE`: set `CORTEX_URL=https://<your name>` in its place. A pattern saved in Settings, Access still applies.

On the first start of a new version, before it changes the database, core copies `cortex.db` to `backups/snapshots/pre-<version>-<time>.db` in the data volume. The last five snapshots are kept.

## Roll back

A version refuses to start on a database a newer version has opened, and its log says so. To go back from, say, 0.8.0 to 0.7.0:

1. Stop Cortex:

   ```sh
   docker compose down
   ```

2. Check out the older version, by tag or commit:

   ```sh
   git checkout <tag-or-commit>
   ```

3. Find the snapshot taken when 0.8.0 first started:

   ```sh
   docker compose run --rm --no-deps --entrypoint ls core /data/backups/snapshots
   ```

4. Copy it over the database:

   ```sh
   docker compose run --rm --no-deps --entrypoint cp core /data/backups/snapshots/pre-0.8.0-<time>.db /data/cortex.db
   ```

5. Build and start Cortex:

   ```sh
   docker compose up --build -d --wait
   ```

Anything done in 0.8.0 after that snapshot is lost from the database; workspace files are not touched. A full backup restores the workspace too: see [operations.md](operations.md#restore).
