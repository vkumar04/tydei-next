import { headers } from "next/headers"
import { auth } from "@/lib/auth-server"
import { getMyNotifications } from "@/lib/actions/notifications/in-app"

export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }

  const data = await getMyNotifications()
  return Response.json(data, {
    headers: { "Cache-Control": "no-store" },
  })
}
