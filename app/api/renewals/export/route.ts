import { connection, NextResponse, type NextRequest } from "next/server"
import { headers } from "next/headers"
import { getActiveSession } from "@/lib/auth/active-session"
import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import {
  getExpiringContracts,
  type ExpiringContract,
} from "@/lib/actions/renewals"
import {
  generateRenewalsICS,
  type RenewalEvent,
} from "@/lib/renewals/ics-export"

export async function GET(request: NextRequest) {
  await connection()
  try {
    const session = await getActiveSession(await headers())
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const member = await prisma.member.findFirst({
      ...primaryMembershipOf(session.user.id),
      include: {
        organization: {
          include: { facility: true, vendor: true },
        },
      },
    })

    const facilityId = member?.organization?.facility?.id ?? null
    const vendorId = member?.organization?.vendor?.id ?? null

    if (!facilityId && !vendorId) {
      return NextResponse.json(
        { error: "No facility or vendor associated with this account" },
        { status: 403 },
      )
    }

    const url = new URL(request.url)
    const windowParam = url.searchParams.get("windowDays")
    const parsedWindow = windowParam ? Number.parseInt(windowParam, 10) : NaN
    const windowDays = Number.isFinite(parsedWindow) && parsedWindow > 0 ? parsedWindow : 365

    const contracts: ExpiringContract[] = await getExpiringContracts({
      ...(facilityId ? { facilityId } : { vendorId: vendorId as string }),
      windowDays,
    })

    const events: RenewalEvent[] = contracts.map((c) => ({
      contractId: c.id,
      contractName: c.name,
      vendorName: c.vendorName,
      expirationDate: c.expirationDate,
      daysRemaining: c.daysUntilExpiry,
    }))

    const ics = generateRenewalsICS(events, facilityId ? "facility" : "vendor")

    const today = new Date().toISOString().slice(0, 10)
    const filename = `renewals-${today}.ics`

    return new Response(ics, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    })
  } catch (error) {
    console.error("[renewals/export] error:", error)
    return NextResponse.json(
      { error: "Failed to generate calendar export" },
      { status: 500 },
    )
  }
}
