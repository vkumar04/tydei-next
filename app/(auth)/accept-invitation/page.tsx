import { Suspense } from "react"
import { headers } from "next/headers"
import Link from "next/link"

import { AuthCard } from "@/components/auth/auth-card"
import { Skeleton } from "@/components/ui/skeleton"
import { AcceptInvitationForm } from "@/components/auth/accept-invitation-form"
import { Button } from "@/components/ui/button"
import { auth } from "@/lib/auth-server"
import { getActiveSession } from "@/lib/auth/active-session"
import { findOpenInvitationRecipient } from "@/lib/auth/invitation-lookup"
import { invitationLifetimeLabel, maskEmail } from "@/lib/auth/invitation-expiry"
import { SignOutButton } from "@/components/auth/sign-out-button"
import { acceptInvitationPath, signUpPathForInvitation } from "@/lib/auth/sign-up-invitation"

function InvitationUnavailable() {
  return (
    <AuthCard
      title="Invitation unavailable"
      description="This invitation can't be opened."
    >
      <p className="text-sm text-muted-foreground">
        It may have expired, already been accepted, or been cancelled.
        Invitations are valid for {invitationLifetimeLabel()} — ask for a new
        one if yours has lapsed.
      </p>
      <Button asChild variant="outline" className="mt-4 w-full">
        <Link href="/dashboard">Go to dashboard</Link>
      </Button>
    </AuthCard>
  )
}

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
    return (
      <AuthCard
        title="Accept invitation"
        description="Sign in, or create your account with the address this invitation was sent to."
      >
        <div className="space-y-2">
          <Button asChild className="w-full">
            <Link href={`/login?callbackUrl=${encodeURIComponent(acceptInvitationPath(id))}`}>
              Sign in
            </Link>
          </Button>
          <Button asChild variant="outline" className="w-full">
            <Link href={signUpPathForInvitation(id)}>Create your account</Link>
          </Button>
        </div>
      </AuthCard>
    )
  }

  const recipient = await findOpenInvitationRecipient(id)
  if (!recipient) return <InvitationUnavailable />

  const invitedEmail = recipient.email.toLowerCase()
  const signedInEmail = session.user.email?.toLowerCase()

  if (signedInEmail && invitedEmail !== signedInEmail) {
    return (
      <AuthCard
        title="Wrong account"
        description="This invitation is for a different email address."
      >
        <p className="text-sm text-muted-foreground">
          You&apos;re signed in as{" "}
          <span className="font-medium text-foreground">{session.user.email}</span>
          , but this invitation was sent to{" "}
          <span className="font-medium text-foreground">{maskEmail(recipient.email)}</span>.
          Sign out and sign back in with that address to accept it.
        </p>
        <div className="mt-4 space-y-2">
          <SignOutButton
            redirectTo={`/login?callbackUrl=${encodeURIComponent(`/accept-invitation?id=${id}`)}`}
            label="Sign out and switch account"
          />
          <Button asChild variant="outline" className="w-full">
            <Link href="/dashboard">Go to dashboard</Link>
          </Button>
        </div>
      </AuthCard>
    )
  }

  let invitation: Awaited<ReturnType<typeof auth.api.getInvitation>> | null = null
  try {
    invitation = await auth.api.getInvitation({
      query: { id },
      headers: requestHeaders,
    })
  } catch {
    invitation = null
  }

  if (!invitation) return <InvitationUnavailable />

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
