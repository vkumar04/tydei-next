import { headers } from "next/headers"
import { auth } from "@/lib/auth-server"
import { prisma } from "@/lib/db"
import { getOpenAlertCount } from "@/lib/actions/alerts"

export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })

  if (user?.role !== "facility" && user?.role !== "vendor") {
    return Response.json({ count: 0 }, { headers: { "Cache-Control": "no-store" } })
  }

  const count = await getOpenAlertCount({ portalType: user.role })
  return Response.json({ count }, { headers: { "Cache-Control": "no-store" } })
}
