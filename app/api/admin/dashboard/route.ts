import { headers } from "next/headers"
import { getActiveSession } from "@/lib/auth/active-session"
import { prisma } from "@/lib/db"
import {
  getAdminDashboardStats,
  getAdminRecentActivity,
  getAdminPendingActions,
} from "@/lib/actions/admin/dashboard"

export async function GET() {
  const session = await getActiveSession(await headers())
  if (!session) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== "admin") {
    return Response.json({ error: "Forbidden" }, { status: 403 })
  }

  const [stats, activity, pending] = await Promise.all([
    getAdminDashboardStats(),
    getAdminRecentActivity(10),
    getAdminPendingActions(),
  ])

  return Response.json(
    { stats, activity, pending },
    { headers: { "Cache-Control": "no-store" } },
  )
}
