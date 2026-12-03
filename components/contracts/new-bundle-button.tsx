"use client"

import Link from "next/link"
import { Button } from "@/components/ui/button"
import { useCanMutate } from "@/components/shared/auth/access-context"

export function NewBundleButton() {
  const canMutate = useCanMutate()
  if (!canMutate) return null
  return (
    <Button asChild>
      <Link href="/dashboard/contracts/bundles/new">+ New bundle</Link>
    </Button>
  )
}
