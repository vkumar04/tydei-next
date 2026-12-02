import { requireAdmin } from "@/lib/actions/auth"
import { AdminCategoriesClient } from "@/components/admin/admin-categories-client"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { ArrowLeft } from "lucide-react"

export default async function AdminCategoriesPage() {
  await requireAdmin()

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/admin/dashboard">
          <Button variant="ghost" size="icon" aria-label="Back to dashboard">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Product Categories</h1>
          <p className="text-sm text-muted-foreground">
            Shared categories are visible to every facility. Facility categories are private until promoted.
          </p>
        </div>
      </div>
      <AdminCategoriesClient />
    </div>
  )
}
