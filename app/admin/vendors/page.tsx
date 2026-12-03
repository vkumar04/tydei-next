import { requireAdmin } from "@/lib/actions/auth"
import { VendorTable } from "@/components/admin/vendor-table"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { ArrowLeft } from "lucide-react"

interface AdminVendorsPageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

export default async function AdminVendorsPage({ searchParams }: AdminVendorsPageProps) {
  await requireAdmin()
  const params = await searchParams
  const action = Array.isArray(params.action) ? params.action[0] : params.action

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-4">
          <Link href="/admin/dashboard">
            <Button variant="ghost" size="icon">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Vendors</h1>
            <p className="text-muted-foreground">
              Manage vendor organizations and their access
            </p>
          </div>
        </div>
      </div>
      <VendorTable initialCreateOpen={action === "new"} />
    </div>
  )
}
