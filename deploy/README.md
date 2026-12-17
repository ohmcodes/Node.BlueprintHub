# Deployment checklist

1. `NODE_ENV=production`, a fixed `SECRET`, and `BASE_URL` starting with `https://` (this turns on secure cookies).
2. Put the app behind a TLS reverse proxy and set `TRUST_PROXY` to the proxy's address(es) (comma separated; `true` only if the app port is not reachable directly). Without it every visitor shares one rate limit.
   Only set it when the proxy is the sole way in, or clients can fake their address. The Compose file
   publishes the port on `127.0.0.1` by default (`BIND_ADDRESS`), which keeps it that way for a proxy on the same host.
3. Keep `DATA_DIR` on a local disk, not a network share. SQLite locking is unreliable there.
4. Run exactly one instance. Rate limit counters are in memory and SQLite is a local file.
5. Copy backups off the server. The scheduled ones sit in `DATA_DIR/backups`: each `<name>.db` has a `<name>.files/`
   folder with the avatars (`uploads/`) and blueprint images (`media/`) of that moment. Copy both, e.g. with `rsync -aH`.
6. Set `SMTP_HOST`, `SMTP_PASS` and the other `SMTP_*` values, or password reset links only reach the server log.
7. Set `ADMIN_KEY`, enrol your maintainer account at `/admin/setup`, and keep the server clock correct
   (two-factor codes depend on it). You may remove the key afterwards.
8. Check that `screens/pages/terms.eta` and `privacy.eta` match how you run the site.

## Restore a backup

Stop the app, replace `DATA_DIR/blueprinthub.db` with the backup file, delete
`blueprinthub.db-wal` and `blueprinthub.db-shm` if present, copy the backup's
`<name>.files/uploads` and `<name>.files/media` over `DATA_DIR/uploads` and `DATA_DIR/media`, and start again.
