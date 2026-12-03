"use client"

import {
  useMutation,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query"
import { toast } from "sonner"
import {
  clientErrorMessage,
  isActionFailure,
  type ActionFailure,
} from "@/lib/action-result"

const DEFAULT_ERROR = "Something went wrong. Please try again."

export function useToastMutation<TArgs = void, TData = unknown>(
  mutationFn: (args: TArgs) => Promise<TData | ActionFailure>,
  cfg: {
    invalidate?: QueryKey[]
    success?: string | ((data: TData) => string)
    error?: string
    onSuccess?: (data: TData, args: TArgs) => void
    invalidateOnFailure?: (failure: ActionFailure) => boolean
  } = {},
) {
  const qc = useQueryClient()
  return useMutation<TData, Error, TArgs>({
    mutationFn: async (args) => {
      const result = await mutationFn(args)
      if (isActionFailure(result)) {
        if (cfg.invalidateOnFailure?.(result) && cfg.invalidate) {
          for (const key of cfg.invalidate) qc.invalidateQueries({ queryKey: key })
        }
        throw new Error(result.error)
      }
      return result
    },
    onSuccess: (data, args) => {
      if (cfg.invalidate) {
        for (const key of cfg.invalidate) {
          qc.invalidateQueries({ queryKey: key })
        }
      }
      cfg.onSuccess?.(data, args)
      if (cfg.success !== undefined) {
        toast.success(
          typeof cfg.success === "function" ? cfg.success(data) : cfg.success,
        )
      }
    },
    onError: cfg.error
      ? (e) => toast.error(clientErrorMessage(e, cfg.error ?? DEFAULT_ERROR))
      : undefined,
  })
}
