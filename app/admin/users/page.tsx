import { requireAdmin } from "@/lib/actions/auth"
import { UserTable } from "@/components/admin/user-table"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { ArrowLeft } from "lucide-react"

interface AdminUsersPageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

function firstParam(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value
  return v ? v : undefined
}

export default async function AdminUsersPage({ searchParams }: AdminUsersPageProps) {
  await requireAdmin()
  const params = await searchParams
  const facilityId = firstParam(params.facilityId)
  const vendorId = firstParam(params.vendorId)
  const initialCreateOpen = firstParam(params.action) === "new"

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <Button asChild variant="ghost" size="icon" aria-label="Back to dashboard">
          <Link href="/admin/dashboard">
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">User Management</h1>
          <p className="text-muted-foreground">
            Create and manage user accounts — each belongs to one facility or vendor
          </p>
        </div>
      </div>
      <UserTable
        key={`${facilityId ?? ""}|${vendorId ?? ""}`}
        facilityId={facilityId}
        vendorId={vendorId}
        initialCreateOpen={initialCreateOpen}
      />
    </div>
  )
}
