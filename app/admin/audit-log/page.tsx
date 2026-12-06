import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { requireAdmin } from "@/lib/actions/auth"
import { AuditLogClient } from "@/components/admin/audit-log-client"
import { Button } from "@/components/ui/button"

export default async function AdminAuditLogPage() {
  await requireAdmin()

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <Link href="/admin/dashboard">
          <Button variant="ghost" size="icon" aria-label="Back to dashboard">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Audit Log</h1>
          <p className="text-muted-foreground">
            Every recorded change across the platform, newest first. Read-only.
          </p>
        </div>
      </div>
      <AuditLogClient />
    </div>
  )
}
