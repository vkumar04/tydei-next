import { AuthCard } from "@/components/auth/auth-card"
import { SignUpForm } from "@/components/auth/sign-up-form"

export const ensureStatic = "navigation"

export default function SignUpPage() {
  return (
    <AuthCard
      title="Create an account"
      description="Use the email address your invitation was sent to, then open the invitation link to join your organization"
      showTermsFooter={false}
    >
      <SignUpForm />
    </AuthCard>
  )
}
