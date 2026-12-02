"use client"

import {
  useMutation,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query"
import { toast } from "sonner"

export function useToastMutation<TArgs = void, TData = unknown>(
  mutationFn: (args: TArgs) => Promise<TData>,
  cfg: {
    invalidate?: QueryKey[]
    success?: string | ((data: TData) => string)
    error?: string
    onSuccess?: (data: TData, args: TArgs) => void
  } = {},
) {
  const qc = useQueryClient()
  return useMutation<TData, Error, TArgs>({
    mutationFn,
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
      ? (e) => toast.error(e.message || cfg.error)
      : undefined,
  })
}
