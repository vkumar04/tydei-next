import type { Prisma } from "@/lib/generated/prisma/client"

export const DEFAULT_STATEMENT_TIMEOUT_MS = 30_000

export const LONG_IMPORT_STATEMENT_TIMEOUT_MS = 120_000

export function positiveIntFromEnv(
  raw: string | undefined,
  fallback: number,
): number {
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

export async function raiseStatementTimeout(
  tx: Prisma.TransactionClient,
  ms: number = LONG_IMPORT_STATEMENT_TIMEOUT_MS,
): Promise<void> {
  await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(ms)}, true)`
}
