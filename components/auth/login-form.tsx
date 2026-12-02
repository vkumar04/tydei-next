"use client"

import { useState, useSyncExternalStore, useTransition } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { motion } from "motion/react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { signIn } from "@/lib/auth"
import { resendVerificationEmail } from "@/lib/actions/auth"
import { loginSchema, type LoginInput } from "@/lib/validators"
import { DemoLoginButtons } from "./demo-login-buttons"
import type { DemoAccount } from "@/lib/auth/demo-accounts"
import { staggerContainer, fadeInUp } from "@/lib/animations"
import { loginReasonMessage } from "@/lib/auth/login-reason"

function subscribeToNothing() {
  return () => {}
}

function currentReasonMessage(): string | null {
  return loginReasonMessage(new URLSearchParams(window.location.search).get("reason"))
}

function noReasonMessage(): string | null {
  return null
}

function safeDestination(callbackUrl: string | null): string {
  if (!callbackUrl) return "/dashboard"
  if (!callbackUrl.startsWith("/") || callbackUrl.startsWith("//")) {
    return "/dashboard"
  }
  return callbackUrl
}

interface LoginFormProps {
  demoAccounts?: DemoAccount[] | null
}

export function LoginForm({ demoAccounts }: LoginFormProps) {
  const [isPending, startTransition] = useTransition()
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  )
  const reasonMessage = useSyncExternalStore(
    subscribeToNothing,
    currentReasonMessage,
    noReasonMessage,
  )
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null)
  const [isResending, startResend] = useTransition()

  function handleResendVerification() {
    if (!unverifiedEmail) return
    startResend(async () => {
      await resendVerificationEmail(unverifiedEmail)
      toast.success("If that address needs verifying, a new link is on its way.")
    })
  }

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
  })

  function onSubmit(data: LoginInput) {
    startTransition(async () => {
      try {
        const result = await signIn.email({
          email: data.email,
          password: data.password,
        })
        if (result.error) {
          const { message, status, code } = result.error
          if (code === "EMAIL_NOT_VERIFIED") {
            setUnverifiedEmail(data.email)
            toast.error(
              "Verify your email to sign in — we've sent you a fresh link.",
            )
          } else {
            toast.error(message || `Sign-in failed (status ${status ?? "?"})`)
          }
        } else {
          const destination = safeDestination(
            new URLSearchParams(window.location.search).get("callbackUrl"),
          )
          window.location.assign(destination)
        }
      } catch {
        toast.error("Something went wrong")
      }
    })
  }

  function handleDemoFill(email: string, password: string) {
    setValue("email", email)
    setValue("password", password)
  }

  return (
    <motion.form
      onSubmit={handleSubmit(onSubmit)}
      method="post"
      className="space-y-4"
      variants={staggerContainer}
      initial="hidden"
      animate="show"
    >
      {reasonMessage && (
        <motion.div
          variants={fadeInUp}
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-foreground"
        >
          {reasonMessage}
        </motion.div>
      )}

      <motion.div variants={fadeInUp} className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          type="email"
          placeholder="you@example.com"
          {...register("email")}
        />
        {errors.email && (
          <p className="text-xs text-destructive">{errors.email.message}</p>
        )}
      </motion.div>

      <motion.div variants={fadeInUp} className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          type="password"
          {...register("password")}
        />
        {errors.password && (
          <p className="text-xs text-destructive">{errors.password.message}</p>
        )}
      </motion.div>

      <motion.div variants={fadeInUp}>
        <Button type="submit" className="w-full" disabled={!hydrated || isPending}>
          {(isPending || !hydrated) && (
            <Loader2 className="mr-2 size-4 animate-spin" />
          )}
          Sign in
        </Button>
      </motion.div>

      {unverifiedEmail && (
        <motion.div
          variants={fadeInUp}
          className="rounded-lg border border-border bg-muted/50 p-3 text-sm"
        >
          <p className="text-muted-foreground">
            <span className="font-medium text-foreground">
              Your email isn&apos;t verified yet.
            </span>{" "}
            Check your inbox for the link — it may take a minute to arrive.
          </p>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto px-0 text-primary"
            onClick={handleResendVerification}
            disabled={isResending}
          >
            {isResending && <Loader2 className="mr-2 size-3 animate-spin" />}
            Send another verification email
          </Button>
        </motion.div>
      )}

      {demoAccounts && demoAccounts.length > 0 && (
        <motion.div variants={fadeInUp}>
          <DemoLoginButtons
            accounts={demoAccounts}
            onFill={handleDemoFill}
            isLoading={isPending}
          />
        </motion.div>
      )}

      <motion.p variants={fadeInUp} className="text-center text-sm text-muted-foreground">
        Don&apos;t have an account?{" "}
        <Link href="/sign-up" className="font-medium text-primary hover:underline">
          Contact your administrator
        </Link>
      </motion.p>
    </motion.form>
  )
}
