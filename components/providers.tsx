"use client"

import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query"
import { ThemeProvider } from "next-themes"
import { toast, Toaster } from "sonner"
import { useEffect, useState } from "react"

export function isStaleActionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /failed to find server action|server action .*was not found on the server|this request might be from an older or newer deployment|failed-to-find-server-action/i.test(
    msg,
  )
}

const RELOAD_GUARD_KEY = "tydei_stale_action_reload_at"
const RELOAD_GUARD_MS = 20_000
let handledThisSession = false

function reloadWithCacheBust() {
  const url = new URL(window.location.href)
  url.searchParams.set("_v", String(Date.now()))
  window.location.replace(url.toString())
}

function showReloadToast() {
  toast.error("App was updated — reload to continue", {
    description:
      "Your browser is running an older version. Reload to pick up the latest server actions.",
    duration: Infinity,
    action: { label: "Reload", onClick: reloadWithCacheBust },
  })
}

function handleStaleAction(err: unknown): boolean {
  if (!isStaleActionError(err)) return false
  if (handledThisSession) return true
  handledThisSession = true

  let last = 0
  try {
    last = Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) || 0)
  } catch {
  }
  const now = Date.now()
  if (now - last < RELOAD_GUARD_MS) {
    showReloadToast()
    return true
  }
  try {
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(now))
  } catch {
  }
  reloadWithCacheBust()
  return true
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60_000,
            gcTime: 10 * 60_000,
          },
        },
        queryCache: new QueryCache({
          onError: (err) => handleStaleAction(err),
        }),
        mutationCache: new MutationCache({
          onError: (err) => handleStaleAction(err),
        }),
      })
  )

  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => handleStaleAction(e.reason)
    const onError = (e: ErrorEvent) => handleStaleAction(e.error ?? e.message)
    window.addEventListener("unhandledrejection", onRejection)
    window.addEventListener("error", onError)
    return () => {
      window.removeEventListener("unhandledrejection", onRejection)
      window.removeEventListener("error", onError)
    }
  }, [])

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem
      disableTransitionOnChange
    >
      <QueryClientProvider client={queryClient}>
        {children}
        <Toaster position="top-right" richColors />
      </QueryClientProvider>
    </ThemeProvider>
  )
}
