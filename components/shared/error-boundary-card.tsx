"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"

export function ErrorBoundaryCard({
  error,
  retry,
  segment,
}: {
  error: Error & { digest?: string }
  retry: () => void
  segment: string
}) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    console.error(`[${segment} error boundary]`, {
      message: error.message,
      digest: error.digest,
      stack: error.stack,
    })
  }, [error, segment])

  return (
    <div className="flex flex-col items-center justify-center py-20 gap-4">
      <h2 className="text-xl font-semibold">Something went wrong</h2>
      <p className="text-sm text-muted-foreground max-w-md text-center">
        {clientErrorMessage(error, "An unexpected error occurred. Please try again.")}
      </p>
      {error.digest && (
        <div className="flex flex-col items-center gap-2 max-w-md">
          <p className="text-xs text-muted-foreground">
            Error reference (share with support):
          </p>
          <div className="flex items-center gap-2">
            <code className="rounded bg-muted px-2 py-1 text-xs font-mono">
              {error.digest}
            </code>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void navigator.clipboard
                  .writeText(error.digest ?? "")
                  .then(() => {
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1500)
                  })
              }}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      )}
      <Button onClick={retry}>Try Again</Button>
    </div>
  )
}
