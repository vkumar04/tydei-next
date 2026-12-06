"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { deleteBundle } from "@/lib/actions/bundles"
import { ReadOnlyGuard } from "@/components/shared/auth/can"

export function BundleDeleteButton({
  bundleId,
  bundleLabel,
}: {
  bundleId: string
  bundleLabel: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  async function handleDelete() {
    setDeleting(true)
    try {
      const result = await deleteBundle(bundleId)
      if (!result.ok) {
        toast.error(`Couldn't delete the bundle: ${result.error}`)
        setDeleting(false)
        return
      }
      toast.success("Bundle deleted")
      router.push("/dashboard/contracts/bundles")
      router.refresh()
    } catch {
      toast.error("Couldn't delete the bundle. Please try again.")
      setDeleting(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <ReadOnlyGuard title="Read-only access can't delete bundles">
        <AlertDialogTrigger asChild>
          <Button variant="outline" size="sm">
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            Delete bundle
          </Button>
        </AlertDialogTrigger>
      </ReadOnlyGuard>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this bundle?</AlertDialogTitle>
          <AlertDialogDescription>
            &ldquo;{bundleLabel}&rdquo; and all of its members will be removed.
            Member contracts themselves are untouched.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={deleting}
            onClick={(e) => {
              e.preventDefault()
              void handleDelete()
            }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {deleting ? "Deleting…" : "Delete"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
