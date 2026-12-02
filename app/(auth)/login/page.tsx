import Link from "next/link"
import { AuthCard } from "@/components/auth/auth-card"
import { LoginForm } from "@/components/auth/login-form"
import { DEMO_LOGIN_ACCOUNTS, demoLoginsEnabled } from "@/lib/auth/demo-accounts"

export const ensureStatic = "navigation"

export default function LoginPage() {
  const demoAccounts = demoLoginsEnabled() ? [...DEMO_LOGIN_ACCOUNTS] : null

  return (
    <AuthCard
      title="Welcome back"
      description="Sign in to access your contract management dashboard"
      footer={
        <div className="text-center">
          <Link
            href="/admin"
            className="text-xs text-muted-foreground hover:text-primary transition-colors"
          >
            Operator/Admin Portal
          </Link>
        </div>
      }
    >
      <LoginForm demoAccounts={demoAccounts} />
    </AuthCard>
  )
}
