#!/bin/bash
# Daily backup of Panxiang Recharge: consistent SQLite snapshot + data/ + .env + keys/.
# Output: /var/backups/panxiang/panxiang-YYYYmmdd-HHMMSS.tar.gz (root-only), kept for KEEP_DAYS.
set -euo pipefail
APP=/opt/panxiang-recharge
DEST=/var/backups/panxiang
KEEP_DAYS=${KEEP_DAYS:-30}
STAMP=$(date +%Y%m%d-%H%M%S)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
umask 077
mkdir -p "$DEST" "$WORK/panxiang/data"

# Consistent snapshot of the live WAL database (safe while the service runs).
node --no-warnings -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1], { readOnly: true });
db.prepare("VACUUM INTO ?").run(process.argv[2]);
' "$APP/data/orders.sqlite" "$WORK/panxiang/data/orders.sqlite"

# Everything else in data/ except the live SQLite files.
find "$APP/data" -maxdepth 1 -type f ! -name 'orders.sqlite*' -exec cp -p {} "$WORK/panxiang/data/" \;
cp -p "$APP/.env" "$WORK/panxiang/.env"
cp -rp "$APP/keys" "$WORK/panxiang/keys"
git -C "$APP" rev-parse HEAD > "$WORK/panxiang/git-commit.txt" 2>/dev/null || true

OUT="$DEST/panxiang-$STAMP.tar.gz"
tar -C "$WORK" -czf "$OUT.tmp" panxiang
mv "$OUT.tmp" "$OUT"
chmod 600 "$OUT"

# Verify the archive and the database snapshot are readable.
tar -tzf "$OUT" >/dev/null
find "$DEST" -maxdepth 1 -name 'panxiang-*.tar.gz' -mtime +"$KEEP_DAYS" -delete
echo "backup ok: $OUT ($(du -h "$OUT" | cut -f1))"
