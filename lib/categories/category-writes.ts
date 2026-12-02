import { z } from "zod"
import type { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"
import {
  categoryVisibleWhere,
  findCanonicalMatch,
  findVisibleCategoryByName,
} from "@/lib/categories/category-scope"

type PrismaClientOrTx = typeof prisma | Prisma.TransactionClient

export type CategoryActor =
  | { kind: "facility"; facilityId: string }
  | { kind: "admin" }

export function actorFacilityId(actor: CategoryActor): string | null {
  return actor.kind === "facility" ? actor.facilityId : null
}

export function categoryEditableWhere(
  actor: CategoryActor,
  id: string,
): Prisma.ProductCategoryWhereInput {
  return actor.kind === "admin" ? { id } : { id, facilityId: actor.facilityId }
}

const nameField = z
  .string()
  .trim()
  .min(1, "Category name is required")
  .max(120, "Category name must be 120 characters or fewer")

const descriptionField = z
  .string()
  .trim()
  .max(500, "Description must be 500 characters or fewer")
  .nullable()
  .optional()
  .transform((v) => (v ? v : null))

export const createCategoryInputSchema = z.object({
  name: nameField,
  description: descriptionField,
  parentId: z.string().trim().min(1).nullable().optional(),
})

export const updateCategoryInputSchema = z.object({
  name: nameField.optional(),
  description: z
    .string()
    .trim()
    .max(500, "Description must be 500 characters or fewer")
    .nullable()
    .optional(),
  parentId: z.string().trim().min(1).nullable().optional(),
})

export type CreateCategoryInput = z.input<typeof createCategoryInputSchema>
export type UpdateCategoryInput = z.input<typeof updateCategoryInputSchema>

export interface CategoryWriteResult {
  id: string
  name: string
  description: string | null
  parentId: string | null
  isGlobal: boolean
  existed: boolean
}

const ROW_SELECT = {
  id: true,
  name: true,
  description: true,
  parentId: true,
  facilityId: true,
} as const satisfies Prisma.ProductCategorySelect

type Row = Prisma.ProductCategoryGetPayload<{ select: typeof ROW_SELECT }>

function toResult(row: Row, existed: boolean): CategoryWriteResult {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    parentId: row.parentId,
    isGlobal: row.facilityId === null,
    existed,
  }
}

export function isUniqueViolation(err: unknown): boolean {
  return (
    !!err &&
    typeof err === "object" &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  )
}

function assertParentAllowed(
  visible: readonly Row[],
  parentId: string,
  selfId: string | null,
): void {
  const byId = new Map(visible.map((r) => [r.id, r] as const))
  if (!byId.has(parentId)) throw new Error("Parent category not found")
  if (selfId === null) return
  let cursor: string | null = parentId
  const seen = new Set<string>()
  while (cursor && !seen.has(cursor)) {
    if (cursor === selfId) throw new Error("A category can't be nested under itself")
    seen.add(cursor)
    cursor = byId.get(cursor)?.parentId ?? null
  }
}

export async function createScopedCategory(
  client: PrismaClientOrTx,
  actor: CategoryActor,
  input: CreateCategoryInput,
): Promise<CategoryWriteResult> {
  const data = createCategoryInputSchema.parse(input)
  const facilityId = actorFacilityId(actor)
  const visible = await client.productCategory.findMany({
    where: categoryVisibleWhere(facilityId),
    select: ROW_SELECT,
    orderBy: { createdAt: "asc" },
  })
  const existing = findCanonicalMatch(visible, facilityId, data.name)
  if (existing) return toResult(existing, true)
  if (data.parentId) assertParentAllowed(visible, data.parentId, null)
  try {
    const created = await client.productCategory.create({
      data: {
        name: data.name,
        description: data.description,
        parentId: data.parentId ?? null,
        facilityId,
      },
      select: ROW_SELECT,
    })
    return toResult(created, false)
  } catch (err) {
    if (!isUniqueViolation(err)) throw err
    const raced = await findVisibleCategoryByName(client, facilityId, data.name)
    if (!raced) throw err
    const row = visible.find((r) => r.id === raced.id)
    return toResult(
      row ?? { ...raced, description: null, parentId: null },
      true,
    )
  }
}

export async function loadEditableCategory(
  client: PrismaClientOrTx,
  actor: CategoryActor,
  id: string,
): Promise<Row> {
  const row = await client.productCategory.findFirst({
    where: categoryEditableWhere(actor, id),
    select: ROW_SELECT,
  })
  if (!row) {
    throw new Error(
      actor.kind === "facility"
        ? "Category not found. Shared categories are managed by an administrator; you can only change your facility's own categories."
        : "Category not found",
    )
  }
  return row
}

export async function updateScopedCategory(
  client: PrismaClientOrTx,
  actor: CategoryActor,
  id: string,
  input: UpdateCategoryInput,
): Promise<CategoryWriteResult> {
  const data = updateCategoryInputSchema.parse(input)
  const row = await loadEditableCategory(client, actor, id)
  const visible = await client.productCategory.findMany({
    where: categoryVisibleWhere(row.facilityId),
    select: ROW_SELECT,
    orderBy: { createdAt: "asc" },
  })
  if (data.name !== undefined) {
    const clash = findCanonicalMatch(
      visible.filter((r) => r.id !== row.id),
      row.facilityId,
      data.name,
    )
    if (clash) throw new Error(`A category named "${clash.name}" already exists`)
  }
  if (data.parentId) assertParentAllowed(visible, data.parentId, row.id)
  try {
    const updated = await client.productCategory.update({
      where: { id: row.id, facilityId: row.facilityId },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.description !== undefined && { description: data.description || null }),
        ...(data.parentId !== undefined && { parentId: data.parentId }),
      },
      select: ROW_SELECT,
    })
    return toResult(updated, false)
  } catch (err) {
    if (isUniqueViolation(err)) throw new Error(`A category named "${data.name ?? row.name}" already exists`)
    throw err
  }
}

export async function countCategoryContracts(
  client: PrismaClientOrTx,
  id: string,
): Promise<number> {
  return client.contract.count({
    where: {
      OR: [
        { productCategoryId: id },
        { contractCategories: { some: { productCategoryId: id } } },
      ],
    },
  })
}

export async function deleteScopedCategory(
  tx: Prisma.TransactionClient,
  actor: CategoryActor,
  id: string,
): Promise<void> {
  const row = await loadEditableCategory(tx, actor, id)
  const inUse = await countCategoryContracts(tx, row.id)
  if (inUse > 0) {
    throw new Error(
      `"${row.name}" is used by ${inUse} contract${inUse === 1 ? "" : "s"}. Change the category on ${inUse === 1 ? "that contract" : "those contracts"} before deleting it.`,
    )
  }
  await tx.productCategory.updateMany({
    where: { parentId: row.id },
    data: { parentId: null },
  })
  await tx.productCategory.delete({ where: { id: row.id, facilityId: row.facilityId } })
}

export class GlobalCategoryClashError extends Error {
  constructor(
    public readonly sourceName: string,
    public readonly globalId: string,
    public readonly globalName: string,
  ) {
    super(
      `A shared category named "${globalName}" already exists. Merge "${sourceName}" into it instead.`,
    )
    this.name = "GlobalCategoryClashError"
  }
}

export async function promoteCategoryToGlobalTx(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<CategoryWriteResult> {
  const row = await loadEditableCategory(tx, { kind: "admin" }, id)
  if (row.facilityId === null) return toResult(row, true)
  const globals = await tx.productCategory.findMany({
    where: categoryVisibleWhere(null),
    select: ROW_SELECT,
  })
  const clash = findCanonicalMatch(globals, null, row.name)
  if (clash) throw new GlobalCategoryClashError(row.name, clash.id, clash.name)
  const parentIsGlobal =
    row.parentId === null || globals.some((g) => g.id === row.parentId)
  try {
    const updated = await tx.productCategory.update({
      where: { id: row.id, facilityId: row.facilityId },
      data: { facilityId: null, ...(!parentIsGlobal && { parentId: null }) },
      select: ROW_SELECT,
    })
    return toResult(updated, false)
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new Error(`A shared category named "${row.name}" already exists. Merge into it instead.`)
    }
    throw err
  }
}

export interface MergeCategoryResult {
  targetId: string
  contractsRepointed: number
  contractLinksRepointed: number
  childrenRepointed: number
}

export async function mergeCategoryIntoTx(
  tx: Prisma.TransactionClient,
  sourceId: string,
  targetId: string,
): Promise<MergeCategoryResult> {
  if (sourceId === targetId) throw new Error("Pick a different category to merge into")
  const source = await loadEditableCategory(tx, { kind: "admin" }, sourceId)
  const target = await loadEditableCategory(tx, { kind: "admin" }, targetId)
  if (target.facilityId !== null) {
    throw new Error("Categories can only be merged into a shared (global) category")
  }
  const contracts = await tx.contract.updateMany({
    where: { productCategoryId: source.id },
    data: { productCategoryId: target.id },
  })
  const haveTarget = await tx.contractProductCategory.findMany({
    where: { productCategoryId: target.id },
    select: { contractId: true },
  })
  await tx.contractProductCategory.deleteMany({
    where: {
      productCategoryId: source.id,
      contractId: { in: haveTarget.map((h) => h.contractId) },
    },
  })
  const links = await tx.contractProductCategory.updateMany({
    where: { productCategoryId: source.id },
    data: { productCategoryId: target.id },
  })
  const children = await tx.productCategory.updateMany({
    where: { parentId: source.id, id: { not: target.id } },
    data: { parentId: target.id },
  })
  if (target.parentId === source.id) {
    await tx.productCategory.update({
      where: { id: target.id, facilityId: null },
      data: { parentId: null },
    })
  }
  await tx.productCategory.delete({ where: { id: source.id, facilityId: source.facilityId } })
  return {
    targetId: target.id,
    contractsRepointed: contracts.count,
    contractLinksRepointed: links.count,
    childrenRepointed: children.count,
  }
}
