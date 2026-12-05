"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { formatDistanceToNow } from "date-fns"
import { Checkbox } from "@/components/ui/checkbox"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "sonner"
import { useCanMutate } from "@/components/shared/auth/access-context"
import {
  getRenewalTasks,
  toggleRenewalTask,
  type RenewalTaskItem,
} from "@/lib/actions/renewals/tasks"

interface RenewalTaskChecklistProps {
  contractId: string
  commitmentMet: number
}

export function RenewalTaskChecklist({
  contractId,
  commitmentMet,
}: RenewalTaskChecklistProps) {
  const qc = useQueryClient()
  const canMutate = useCanMutate()

  const { data, isLoading, isError } = useQuery({
    queryKey: queryKeys.renewals.tasks(contractId),
    queryFn: () => getRenewalTasks(contractId, commitmentMet),
    enabled: contractId.length > 0,
  })

  const toggleMutation = useMutation({
    mutationFn: async (args: { taskKey: string; completed: boolean }) => {
      const result = await toggleRenewalTask({
        contractId,
        taskKey: args.taskKey,
        completed: args.completed,
      })
      if (!result.ok) throw new Error(result.error)
      return result.task
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.renewals.tasks(contractId) })
    },
    onError: (err: unknown) => {
      const msg = clientErrorMessage(err, "Failed to update task")
      toast.error(msg)
    },
  })

  if (isLoading) {
    return (
      <div className="space-y-2">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-6 w-full" />
        ))}
      </div>
    )
  }

  if (isError || !data) {
    return (
      <div className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
        Failed to load renewal tasks.
      </div>
    )
  }

  return (
    <ul className="space-y-2">
      {canMutate ? null : (
        <li className="text-xs text-muted-foreground">
          Your access is read-only, so the checklist can't be changed.
        </li>
      )}
      {data.map((t: RenewalTaskItem) => {
        const inputId = `renewal-task-${contractId}-${t.key}`
        return (
          <li key={t.key} className="flex items-start gap-2 text-sm">
            <Checkbox
              id={inputId}
              checked={t.completed}
              disabled={!canMutate || toggleMutation.isPending}
              onCheckedChange={(next) => {
                toggleMutation.mutate({
                  taskKey: t.key,
                  completed: next === true,
                })
              }}
              className="mt-0.5"
            />
            <div className="min-w-0 flex-1">
              <label
                htmlFor={inputId}
                className={[
                  canMutate ? "cursor-pointer" : "cursor-default",
                  t.completed ? "text-muted-foreground line-through" : "",
                ].join(" ")}
              >
                {t.task}
              </label>
              {t.completed && t.completedAt ? (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Completed{" "}
                  {formatDistanceToNow(new Date(t.completedAt), {
                    addSuffix: true,
                  })}
                  {t.completedByName ? ` by ${t.completedByName}` : ""}
                </p>
              ) : null}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
