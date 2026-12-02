import { Suspense } from "react"
import { headers } from "next/headers"
import Link from "next/link"
import { redirect } from "next/navigation"

import { AuthCard } from "@/components/auth/auth-card"
import { Skeleton } from "@/components/ui/skeleton"
import { AcceptInvitationForm } from "@/components/auth/accept-invitation-form"
import { Button } from "@/components/ui/button"
import { auth } from "@/lib/auth-server"
import { getActiveSession } from "@/lib/auth/active-session"

async function AcceptInvitationContent({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>
}) {
  const { id } = await searchParams

  if (!id) {
    return (
      <AuthCard
        title="Invalid invitation"
        description="This invitation link is missing its identifier."
      >
        <p className="text-sm text-muted-foreground">
          Ask whoever invited you to send a fresh invitation.
        </p>
      </AuthCard>
    )
  }

  const requestHeaders = await headers()
  const session = await getActiveSession(requestHeaders)

  if (!session) {
    redirect(
      `/login?callbackUrl=${encodeURIComponent(`/accept-invitation?id=${id}`)}`,
    )
  }

  let invitation: Awaited<ReturnType<typeof auth.api.getInvitation>> | null = null
  let lookupFailed = false
  try {
    invitation = await auth.api.getInvitation({
      query: { id },
      headers: requestHeaders,
    })
  } catch {
    lookupFailed = true
  }

  if (lookupFailed || !invitation) {
    return (
      <AuthCard
        title="Invitation unavailable"
        description="This invitation can't be opened."
      >
        <p className="text-sm text-muted-foreground">
          It may have expired, already been accepted, or been sent to a
          different address. Invitations are valid for 7 days — ask for a new
          one if yours has lapsed.
        </p>
        <Button asChild variant="outline" className="mt-4 w-full">
          <Link href="/dashboard">Go to dashboard</Link>
        </Button>
      </AuthCard>
    )
  }

  const invitedEmail = invitation.email?.toLowerCase()
  const signedInEmail = session.user.email?.toLowerCase()

  if (invitedEmail && signedInEmail && invitedEmail !== signedInEmail) {
    return (
      <AuthCard
        title="Wrong account"
        description="This invitation is for a different email address."
      >
        <p className="text-sm text-muted-foreground">
          You&apos;re signed in as{" "}
          <span className="font-medium text-foreground">{session.user.email}</span>
          , but this invitation was sent to{" "}
          <span className="font-medium text-foreground">{invitation.email}</span>.
          Sign out and sign back in with that address to accept it.
        </p>
        <Button asChild variant="outline" className="mt-4 w-full">
          <Link href="/dashboard">Go to dashboard</Link>
        </Button>
      </AuthCard>
    )
  }

  return (
    <AuthCard
      title="Accept invitation"
      description={`You've been invited to join ${invitation.organizationName ?? "an organization"}.`}
    >
      <AcceptInvitationForm
        invitationId={id}
        organizationName={invitation.organizationName ?? "this organization"}
        role={invitation.role}
      />
    </AuthCard>
  )
}

export default function AcceptInvitationPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  return (
    <Suspense
      fallback={
        <AuthCard title="Invitation" description="Checking your invitation">
          <div className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </AuthCard>
      }
    >
      <AcceptInvitationContent searchParams={searchParams} />
    </Suspense>
  )
}
