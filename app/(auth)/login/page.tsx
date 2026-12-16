import Link from "next/link"
import { AuthCard } from "@/components/auth/auth-card"
import { LoginForm } from "@/components/auth/login-form"
import { DEMO_LOGIN_ACCOUNTS, demoLoginsEnabled } from "@/lib/auth/demo-accounts"

export const ensureStatic = "navigation"

export default function LoginPage() {
  const demoAccounts = demoLoginsEnabled() ? [...DEMO_LOGIN_ACCOUNTS] : null

  return (
    <AuthCard
      title="Sign in"
      description="Contracts, rebates and case costs for your organization"
      footer={
        <div className="text-center">
          <Link
            href="/admin"
            className="text-xs text-muted-foreground hover:text-primary transition-colors"
          >
            Operator or admin portal
          </Link>
        </div>
      }
    >
      <LoginForm demoAccounts={demoAccounts} />
    </AuthCard>
  )
}
