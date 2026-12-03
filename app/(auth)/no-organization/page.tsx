import type { Metadata } from "next"
import { Building2 } from "lucide-react"
import { AuthCard } from "@/components/auth/auth-card"
import { SignOutButton } from "@/components/auth/sign-out-button"

export const ensureStatic = "navigation"

export const metadata: Metadata = {
  title: "Account not linked",
  robots: { index: false, follow: false },
}

export default function NoOrganizationPage() {
  return (
    <AuthCard
      title="Your account isn't linked to an organization yet"
      showTermsFooter={false}
    >
      <div className="space-y-4 text-center">
        <Building2 className="mx-auto size-10 text-primary" aria-hidden="true" />
        <p className="text-sm text-muted-foreground">
          You&apos;re signed in, but your account doesn&apos;t belong to a
          facility or vendor organization. Ask your administrator to send you an
          invitation, then open the link in that email to join.
        </p>
        <SignOutButton variant="outline" />
      </div>
    </AuthCard>
  )
}
