import { connection } from "next/server"
import { unstable_rethrow } from "next/navigation"
import { denyUnlessAdmin } from "@/lib/api/admin-route-auth"
import {
  getAdminDashboardStats,
  getAdminRecentActivity,
  getAdminPendingActions,
} from "@/lib/actions/admin/dashboard"

export async function GET() {
  await connection()
  try {
    const denied = await denyUnlessAdmin()
    if (denied) return denied

    const [stats, activity, pending] = await Promise.all([
      getAdminDashboardStats(),
      getAdminRecentActivity(10),
      getAdminPendingActions(),
    ])

    return Response.json(
      { stats, activity, pending },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (error) {
    unstable_rethrow(error)
    console.error("[/api/admin/dashboard]", error)
    return Response.json(
      { error: "Admin dashboard failed to load" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    )
  }
}
