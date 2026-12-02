"use client"

import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { authClient } from "@/lib/auth"
import { getMyAccount } from "@/lib/actions/account"
import { useToastMutation } from "@/hooks/use-toast-mutation"

export function useMyAccount() {
  return useQuery({
    queryKey: queryKeys.account.me(),
    queryFn: () => getMyAccount(),
  })
}

function unwrap<T>(result: { data: T | null; error: { message?: string } | null }): T {
  if (result.error) {
    throw new Error(result.error.message || "Request failed")
  }
  return result.data as T
}

export function useUpdateAccountName() {
  return useToastMutation(
    async (name: string) => unwrap(await authClient.updateUser({ name })),
    {
      invalidate: [queryKeys.account.me()],
      success: "Name updated",
      error: "Failed to update name",
    },
  )
}

export function useChangeAccountEmail() {
  return useToastMutation(
    async (newEmail: string) =>
      unwrap(
        await authClient.changeEmail({ newEmail, callbackURL: "/dashboard" }),
      ),
    {
      success: "Verification email sent — check your inbox to confirm",
      error: "Failed to change email",
    },
  )
}

export function useChangeAccountPassword() {
  return useToastMutation(
    async (input: { currentPassword: string; newPassword: string }) =>
      unwrap(
        await authClient.changePassword({
          currentPassword: input.currentPassword,
          newPassword: input.newPassword,
          revokeOtherSessions: true,
        }),
      ),
    { success: "Password changed", error: "Failed to change password" },
  )
}
