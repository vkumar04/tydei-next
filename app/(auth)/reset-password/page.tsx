import { Suspense } from "react"
import { redirect } from "next/navigation"
import { AuthCard } from "@/components/auth/auth-card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ResetLinkInvalid,
  ResetPasswordForm,
} from "@/components/auth/reset-password-form"
import { RESET_LINK_INVALID_MESSAGE } from "@/lib/auth/reset-password-result"

interface ResetPasswordPageProps {
  searchParams: Promise<{ token?: string; invite?: string; error?: string }>
}

async function ResetPasswordContent({ searchParams }: ResetPasswordPageProps) {
  const { token, invite, error } = await searchParams

  if (error) {
    return (
      <AuthCard title="Link expired" description="This password link can't be used">
        <ResetLinkInvalid message={RESET_LINK_INVALID_MESSAGE} />
      </AuthCard>
    )
  }

  if (!token) {
    redirect("/login")
  }

  const isInvite = invite === "1"

  return (
    <AuthCard
      title={isInvite ? "Set your password" : "Reset Password"}
      description={
        isInvite
          ? "Choose a password to finish setting up your TYDEi account"
          : "Enter your new password below"
      }
    >
      <ResetPasswordForm token={token} />
    </AuthCard>
  )
}

export default function ResetPasswordPage({ searchParams }: ResetPasswordPageProps) {
  return (
    <Suspense
      fallback={
        <AuthCard title="Reset Password" description="Checking your link">
          <div className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </AuthCard>
      }
    >
      <ResetPasswordContent searchParams={searchParams} />
    </Suspense>
  )
}
