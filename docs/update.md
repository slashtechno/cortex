# Update and roll back

## Update

When a release is out, Settings shows a banner with its notes. In the folder with `compose.yml`:

```sh
curl -fsSLO https://github.com/slashtechno/cortex/releases/latest/download/compose.yml
docker compose pull && docker compose up -d --wait
```

Each release's `compose.yml` names its own image versions, so downloading it is what moves Cortex to the new release. Keep your `.env`; it is not replaced.

The release check runs once a day and can be turned off in Settings, About.

On the first start of a new version, before it changes the database, core copies `cortex.db` to `backups/snapshots/pre-<version>-<time>.db` in the data volume. The last five snapshots are kept.

## Roll back

A version refuses to start on a database a newer version has opened, and its log says so. To go back from, say, 0.8.0 to 0.7.0:

1. Stop Cortex:

   ```sh
   docker compose down
   ```

2. Put the older release's `compose.yml` in place:

   ```sh
   curl -fsSLO https://github.com/slashtechno/cortex/releases/download/v0.7.0/compose.yml
   ```

3. Find the snapshot taken when 0.8.0 first started:

   ```sh
   docker compose run --rm --no-deps --entrypoint ls core /data/backups/snapshots
   ```

4. Copy it over the database:

   ```sh
   docker compose run --rm --no-deps --entrypoint cp core /data/backups/snapshots/pre-0.8.0-<time>.db /data/cortex.db
   ```

5. Start Cortex:

   ```sh
   docker compose up -d --wait
   ```

Anything done in 0.8.0 after that snapshot is lost from the database; workspace files are not touched. A full backup restores the workspace too: see [operations.md](operations.md#restore).
