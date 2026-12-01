import { timingSafeEqual } from "node:crypto"
import { connection } from "next/server"
import { revalidateTag } from "next/cache"
import { facilityAnalyticsTag } from "@/lib/actions/analytics/_cached"
import { prisma } from "@/lib/db"
import { runAlertSynthesisForFacility } from "@/lib/alerts/synthesize-persist"
import { expireContracts, type ExpireContractsResult } from "@/lib/contracts/expire-contracts"

function authorized(request: Request, secret: string): boolean {
  const provided = Buffer.from(request.headers.get("authorization") ?? "")
  const expected = Buffer.from(`Bearer ${secret}`)
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

export async function GET(request: Request) {
  await connection()
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return new Response("Not found", { status: 404 })
  }
  if (!authorized(request, secret)) {
    return new Response("Unauthorized", { status: 401 })
  }

  let lifecycle: ExpireContractsResult | null = null
  try {
    lifecycle = await expireContracts()
    console.info("[expire-contracts]", lifecycle)
  } catch (err) {
    console.error("[expire-contracts]", err)
  }

  const facilities = await prisma.facility.findMany({
    select: { id: true, name: true },
  })

  let created = 0
  let updated = 0
  let resolved = 0
  const failures: Array<{ facilityId: string; reason: string }> = []

  for (const f of facilities) {
    try {
      const result = await runAlertSynthesisForFacility(f.id)
      revalidateTag(facilityAnalyticsTag(f.id), { expire: 0 })
      created += result.created
      updated += result.updated
      resolved += result.resolved
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      console.error("[cron/synthesize-alerts] facility failed", err, {
        facilityId: f.id,
        facilityName: f.name,
      })
      failures.push({ facilityId: f.id, reason })
    }
  }

  return Response.json({
    facilities: facilities.length,
    created,
    updated,
    resolved,
    failures,
    lifecycle,
  })
}
