import { NextResponse } from "next/server"
import { getPrincipal } from "@/lib/auth/principal"

export async function denyUnlessAdmin(): Promise<NextResponse | null> {
  const principal = await getPrincipal()
  if (!principal) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  if (principal.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }
  return null
}
