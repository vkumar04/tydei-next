import { requireAdmin } from "@/lib/actions/auth"
import { HealthSystemTable } from "@/components/admin/health-system-table"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { ArrowLeft } from "lucide-react"

interface AdminHealthSystemsPageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

export default async function AdminHealthSystemsPage({
  searchParams,
}: AdminHealthSystemsPageProps) {
  await requireAdmin()
  const params = await searchParams
  const action = Array.isArray(params.action) ? params.action[0] : params.action

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <Link href="/admin/dashboard">
          <Button variant="ghost" size="icon" aria-label="Back to dashboard">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Health Systems</h1>
          <p className="text-muted-foreground">
            Group facilities into health systems and manage their details
          </p>
        </div>
      </div>
      <HealthSystemTable initialCreateOpen={action === "new"} />
    </div>
  )
}
