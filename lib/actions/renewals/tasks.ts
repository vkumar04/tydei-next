"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { humanizeActionError } from "@/lib/actions/safe-result"
import { unstable_rethrow } from "next/navigation"
import {
  generateRenewalTasks,
  RENEWAL_TASK_KEYS,
  type RenewalTaskKey,
} from "@/lib/renewals/engine"

export interface RenewalTaskItem {
  key: string
  task: string
  completed: boolean
  persisted: boolean
  completedAt: Date | null
  completedById: string | null
  completedByName: string | null
}

export async function getRenewalTasks(
  contractId: string,
  commitmentMet: number = 0,
): Promise<RenewalTaskItem[]> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirst({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })
  if (!contract) return []

  const rows = await prisma.renewalTask.findMany({
    where: { contractId },
    include: {
      completer: { select: { id: true, name: true } },
    },
  })

  const rowByKey = new Map(rows.map((r) => [r.taskKey, r]))
  const template = generateRenewalTasks(commitmentMet)

  const merged: RenewalTaskItem[] = template.map((t) => {
    const row = rowByKey.get(t.key)
    if (!row) {
      return {
        key: t.key,
        task: t.task,
        completed: t.completed,
        persisted: false,
        completedAt: null,
        completedById: null,
        completedByName: null,
      }
    }
    return {
      key: t.key,
      task: t.task,
      completed: row.completed,
      persisted: true,
      completedAt: row.completedAt,
      completedById: row.completedBy,
      completedByName: row.completer?.name ?? null,
    }
  })

  return serialize(merged) as RenewalTaskItem[]
}

function isValidTaskKey(key: string): key is RenewalTaskKey {
  return (RENEWAL_TASK_KEYS as readonly string[]).includes(key)
}

export type ToggleRenewalTaskResult =
  | { ok: true; task: RenewalTaskItem }
  | { ok: false; error: string }

export async function toggleRenewalTask(input: {
  contractId: string
  taskKey: string
  completed: boolean
}): Promise<ToggleRenewalTaskResult> {
  let facilityId: string | null = null
  try {
    const { facility, user } = await requireFacility()
    facilityId = facility.id
    await requireCanMutate()
    return await toggleRenewalTaskFor(input, facility.id, user.id)
  } catch (err) {
    unstable_rethrow(err)
    console.error("[toggleRenewalTask]", err, {
      facilityId,
      contractId: input.contractId,
      taskKey: input.taskKey,
    })
    return { ok: false, error: humanizeActionError(err, "Update renewal task") }
  }
}

async function toggleRenewalTaskFor(
  input: { contractId: string; taskKey: string; completed: boolean },
  facilityId: string,
  userId: string,
): Promise<ToggleRenewalTaskResult> {
  if (!isValidTaskKey(input.taskKey)) {
    return { ok: false, error: `Unknown renewal task: ${input.taskKey}` }
  }

  const contract = await prisma.contract.findFirst({
    where: contractOwnershipWhere(input.contractId, facilityId),
    select: { id: true },
  })
  if (!contract) {
    return { ok: false, error: "Contract not found" }
  }

  const completedBy = input.completed ? userId : null
  const completedAt = input.completed ? new Date() : null

  const row = await prisma.renewalTask.upsert({
    where: {
      contractId_taskKey: {
        contractId: input.contractId,
        taskKey: input.taskKey,
      },
    },
    create: {
      contractId: input.contractId,
      taskKey: input.taskKey,
      completed: input.completed,
      completedBy,
      completedAt,
    },
    update: {
      completed: input.completed,
      completedBy,
      completedAt,
    },
    include: {
      completer: { select: { id: true, name: true } },
    },
  })

  await logAudit({
    userId,
    action: input.completed
      ? "renewal.task_completed"
      : "renewal.task_uncompleted",
    entityType: "renewal_task",
    entityId: row.id,
    metadata: {
      contractId: input.contractId,
      taskKey: input.taskKey,
    },
  })

  const template = generateRenewalTasks(0)
  const tpl = template.find((t) => t.key === input.taskKey)

  const item: RenewalTaskItem = {
    key: row.taskKey,
    task: tpl?.task ?? row.taskKey,
    completed: row.completed,
    persisted: true,
    completedAt: row.completedAt,
    completedById: row.completedBy,
    completedByName: row.completer?.name ?? null,
  }

  return { ok: true, task: serialize(item) as RenewalTaskItem }
}
