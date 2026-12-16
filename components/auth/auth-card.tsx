import Link from "next/link"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { BrandMark } from "@/components/shared/brand-mark"

interface AuthCardProps {
  title: string
  description?: string
  children: React.ReactNode
  footer?: React.ReactNode
  showTermsFooter?: boolean
}

export function AuthCard({ title, description, children, footer, showTermsFooter = true }: AuthCardProps) {
  return (
    <div className="flex animate-fade-in flex-col gap-6">
      <Link
        href="/"
        className="mx-auto"
        aria-label="TYDEi home"
      >
        <BrandMark />
      </Link>

      <Card>
        <CardHeader>
          <CardTitle>
            <h1 className="text-2xl font-semibold">{title}</h1>
          </CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>

      {showTermsFooter && (
        <p className="text-center text-xs text-muted-foreground">
          By signing in, you agree to our Terms of Service and Privacy Policy
        </p>
      )}

      {footer}
    </div>
  )
}
