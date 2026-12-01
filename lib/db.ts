import dns from "node:dns"
import { PrismaClient } from "@/lib/generated/prisma/client"
import type { PoolConfig } from "pg"
import { PrismaPg } from "@prisma/adapter-pg"
import {
  DEFAULT_STATEMENT_TIMEOUT_MS,
  positiveIntFromEnv,
} from "@/lib/db-statement-timeout"

dns.setDefaultResultOrder("ipv6first")

export const SLOW_QUERY_MS = 200

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient }

const poolConfig: PoolConfig = {
  connectionString: process.env.DATABASE_URL,
  max: positiveIntFromEnv(process.env.DATABASE_POOL_MAX, 15),
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 30_000,
  statement_timeout: positiveIntFromEnv(
    process.env.DATABASE_STATEMENT_TIMEOUT_MS,
    DEFAULT_STATEMENT_TIMEOUT_MS,
  ),
}

const adapter = new PrismaPg({ ...poolConfig, family: 0 } as PoolConfig)

function createPrismaClient(): PrismaClient {
  const client = new PrismaClient({
    adapter,
    log: [
      { emit: "event", level: "query" },
      { emit: "stdout", level: "warn" },
      { emit: "stdout", level: "error" },
    ],
  })
  client.$on("query", (e) => {
    if (e.duration > SLOW_QUERY_MS) {
      console.warn(`[prisma:slow-query] ${e.duration}ms ${e.query.slice(0, 1000)}`)
    }
  })
  return client
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient()

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma
