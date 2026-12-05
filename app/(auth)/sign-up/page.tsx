import { AuthCard } from "@/components/auth/auth-card"
import { SignUpForm } from "@/components/auth/sign-up-form"

export const ensureStatic = "navigation"

export default function SignUpPage() {
  return (
    <AuthCard
      title="Create an account"
      description="Open this page from the invitation link in your email, and use the address the invitation was sent to"
      showTermsFooter={false}
    >
      <SignUpForm />
    </AuthCard>
  )
}
