"use client"

import { useState, useTransition } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { resetPassword as resetPasswordAction } from "@/lib/actions/auth"
import { resetPasswordSchema, type ResetPasswordInput } from "@/lib/validators"

interface ResetPasswordFormProps {
  token: string
}

export function ResetPasswordForm({ token }: ResetPasswordFormProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [linkError, setLinkError] = useState<string | null>(null)

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
  })

  function onSubmit(data: ResetPasswordInput) {
    startTransition(async () => {
      try {
        const result = await resetPasswordAction(token, data.password)
        if (result.ok) {
          toast.success("Password reset successfully")
          router.push("/login")
          return
        }
        if (result.reason === "invalid_token") {
          setLinkError(result.error)
          return
        }
        toast.error(result.error)
      } catch {
        toast.error("We couldn't reset your password. Please try again.")
      }
    })
  }

  if (linkError) {
    return <ResetLinkInvalid message={linkError} />
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} method="post" className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="new-password">New Password</Label>
        <Input
          id="new-password"
          type="password"
          placeholder="********"
          {...register("password")}
        />
        {errors.password && (
          <p className="text-xs text-destructive">{errors.password.message}</p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="confirm-new-password">Confirm Password</Label>
        <Input
          id="confirm-new-password"
          type="password"
          placeholder="********"
          {...register("confirmPassword")}
        />
        {errors.confirmPassword && (
          <p className="text-xs text-destructive">{errors.confirmPassword.message}</p>
        )}
      </div>

      <Button type="submit" className="w-full" disabled={isPending}>
        {isPending && <Loader2 className="mr-2 size-4 animate-spin" />}
        Reset Password
      </Button>
    </form>
  )
}

export function ResetLinkInvalid({ message }: { message: string }) {
  return (
    <div className="space-y-4 text-center" role="alert">
      <p className="text-sm text-muted-foreground">{message}</p>
      <Button asChild className="w-full">
        <Link href="/forgot-password">Request a new reset link</Link>
      </Button>
      <Button asChild variant="outline" className="w-full">
        <Link href="/login">Back to Sign In</Link>
      </Button>
    </div>
  )
}
