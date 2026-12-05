import Link from "next/link"
import { MailCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AuthCard } from "@/components/auth/auth-card"

export const ensureStatic = "navigation"

export default function SignUpSuccessPage() {
  return (
    <AuthCard title="Check Your Email">
      <div className="space-y-4 text-center">
        <MailCheck className="mx-auto size-10 text-primary" />
        <p className="text-sm text-muted-foreground">
          If an invitation is waiting for this address, we&apos;ve sent a
          verification link to it. Click the link to activate your account.
          Accounts are by invitation only: if you have not been invited, ask
          your organization&apos;s administrator to invite you.
        </p>
        <Button variant="outline" asChild className="w-full">
          <Link href="/login">Back to Sign In</Link>
        </Button>
      </div>
    </AuthCard>
  )
}
