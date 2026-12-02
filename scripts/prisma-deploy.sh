#!/usr/bin/env bash
set -euo pipefail

CONFIG_FLAG="--config=prisma/prisma.config.ts"

NEEDS_BASELINE=$(bun -e '
import pg from "pg"
const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
const { rows } = await client.query(`
  select to_regclass($$public._prisma_migrations$$) is not null as has_ledger,
         (select count(*)::int from information_schema.tables where table_schema = $$public$$) as tables`)
await client.end()
console.log(!rows[0].has_ledger && rows[0].tables > 0 ? "yes" : "no")
')

if [ "$NEEDS_BASELINE" = "yes" ]; then
  echo "[prisma-deploy] Pre-migrate database detected — marking 0_init baseline as applied…"
  bunx prisma migrate resolve --applied 0_init $CONFIG_FLAG
else
  echo "[prisma-deploy] Baseline not needed (ledger present or database empty)."
fi

echo "[prisma-deploy] Applying any pending migrations…"
bunx prisma migrate deploy $CONFIG_FLAG

echo "[prisma-deploy] Done."
