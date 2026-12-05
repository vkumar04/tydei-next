"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { Button } from "@/components/ui/button"

export default function MarketingError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-4">
      <h2 className="text-xl font-semibold">Something went wrong</h2>
      <p className="text-sm text-muted-foreground max-w-md text-center">
        {clientErrorMessage(error, "An unexpected error occurred. Please try again.")}
      </p>
      <Button onClick={retry}>Try Again</Button>
    </div>
  )
}
