"use client"

import { useTransition } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { authClient } from "@/lib/auth"

interface SignOutButtonProps {
  redirectTo?: string
  label?: string
  variant?: "default" | "outline"
}

export function SignOutButton({
  redirectTo = "/login",
  label = "Sign out",
  variant = "default",
}: SignOutButtonProps) {
  const [isPending, startTransition] = useTransition()

  function handleSignOut() {
    startTransition(async () => {
      await authClient.signOut()
      window.location.assign(redirectTo)
    })
  }

  return (
    <Button
      type="button"
      variant={variant}
      className="w-full"
      onClick={handleSignOut}
      disabled={isPending}
    >
      {isPending && <Loader2 className="mr-2 size-4 animate-spin" />}
      {label}
    </Button>
  )
}
