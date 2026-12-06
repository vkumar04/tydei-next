"use server"

import { primaryMembershipOf } from "@/lib/auth/membership"
import { prisma } from "@/lib/db"
import { requireAuth } from "@/lib/actions/auth"
import { categoryVisibleWhere } from "@/lib/categories/category-scope"
import {
  contractsOwnedByVendor,
  contractsPrimaryOwnedByVendor,
  invoiceDivisionVisibleWhere,
  optionalContractVisibleWhere,
  purchaseOrderLinesVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { vendorAlertScope } from "@/lib/alerts/vendor-alert-scope"
import { alertStatusFilterWhere } from "@/lib/alerts/alert-list-filters"
import type { Prisma } from "@/lib/generated/prisma/client"
import { callerVendorDivisionIds } from "@/lib/divisions/caller-divisions"
import { serialize } from "@/lib/serialize"
import { rateLimit } from "@/lib/rate-limit"
import { displayContractNumber } from "@/lib/contracts/contract-number"
import { insensitiveContains } from "@/lib/db/insensitive-equals"
import {
  pendingSubmissionSearchDescription,
  pendingSubmissionSearchHref,
  searchFacilityPendingSubmissions,
  searchVendorPendingSubmissions,
} from "@/lib/search/pending-submission-search"

export interface SearchResult {
  id: string
  name: string
  description: string | null
  href: string | null
  financialsRestricted?: boolean
  type:
    | "contract"
    | "submission"
    | "vendor"
    | "alert"
    | "purchase_order"
    | "invoice"
    | "report"
    | "category"
    | "cog_item"
}

export interface GroupedSearchResults {
  contracts: SearchResult[]
  submissions: SearchResult[]
  vendors: SearchResult[]
  alerts: SearchResult[]
  purchaseOrders: SearchResult[]
  invoices: SearchResult[]
  reports: SearchResult[]
  categories: SearchResult[]
  cogItems: SearchResult[]
}

const SEARCH_QUERY_MAX_LENGTH = 100

const EMPTY_RESULTS: GroupedSearchResults = {
  contracts: [],
  submissions: [],
  vendors: [],
  alerts: [],
  purchaseOrders: [],
  invoices: [],
  reports: [],
  categories: [],
  cogItems: [],
}

export async function globalSearch(query: string): Promise<GroupedSearchResults> {
  const session = await requireAuth()

  const { success } = rateLimit(`search:${session.user.id}`, 30, 60_000)
  if (!success) {
    throw new Error("Too many requests, try again shortly.")
  }

  const trimmed = query.trim().slice(0, SEARCH_QUERY_MAX_LENGTH)
  if (!trimmed || trimmed.length < 2) return EMPTY_RESULTS

  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(session.user.id),
    include: { organization: { include: { facility: true, vendor: true } } },
  })
  const facilityId = member?.organization?.facility?.id
  const vendorId = member?.organization?.vendor?.id
  const isVendorPortal = !facilityId && Boolean(vendorId)
  const scope = facilityId ? { facilityId } : vendorId ? { vendorId } : null
  if (!scope) return EMPTY_RESULTS
  const vendorDivisionIds =
    !facilityId && vendorId
      ? await callerVendorDivisionIds(session.user.id, vendorId)
      : undefined
  const contractScope =
    "facilityId" in scope ? scope : contractsOwnedByVendor(scope.vendorId, vendorDivisionIds)
  const childContractScope =
    "facilityId" in scope ? {} : optionalContractVisibleWhere(scope.vendorId, vendorDivisionIds)
  const poLinesScope: Prisma.PurchaseOrderWhereInput =
    "facilityId" in scope
      ? {}
      : purchaseOrderLinesVisibleWhere(scope.vendorId, vendorDivisionIds)
  const alertScope: Prisma.AlertWhereInput[] =
    "facilityId" in scope ? [scope] : vendorAlertScope(scope.vendorId, vendorDivisionIds)
  const invoiceScope =
    "facilityId" in scope ? {} : invoiceDivisionVisibleWhere(scope.vendorId, vendorDivisionIds)

  const search = insensitiveContains(trimmed)
  const descriptionMatch: Prisma.ContractWhereInput =
    "facilityId" in scope
      ? { description: search }
      : {
          AND: [
            contractsPrimaryOwnedByVendor(scope.vendorId, vendorDivisionIds),
            { description: search },
          ],
        }

  const safe = <T>(p: Promise<T[]>, label: string): Promise<T[]> =>
    p.catch((err) => {
      console.error(`[globalSearch] ${label} query failed`, err)
      return []
    })

  const [contracts, submissions, vendors, alerts, purchaseOrders, invoices, reports, categories, cogItems] = await Promise.all([
    safe(prisma.contract.findMany({
      where: {
        AND: [
          contractScope,
          {
            OR: [
              { name: search },
              { contractNumber: search },
              descriptionMatch,
            ],
          },
        ],
      },
      select: {
        id: true,
        name: true,
        contractNumber: true,
        status: true,
        vendor: { select: { name: true } },
      },
      take: 5,
      orderBy: { updatedAt: "desc" },
    }), "contracts"),

    facilityId
      ? safe(searchFacilityPendingSubmissions(facilityId, trimmed), "submissions")
      : vendorId
        ? safe(searchVendorPendingSubmissions(vendorId, vendorDivisionIds, trimmed), "submissions")
        : Promise.resolve([]),

    safe(prisma.vendor.findMany({
      where: {
        OR: [
          { name: search },
          { displayName: search },
          { code: search },
        ],
      },
      select: { id: true, name: true, displayName: true, division: true },
      take: 5,
      orderBy: { name: "asc" },
    }), "vendors"),

    safe(prisma.alert.findMany({
      where: {
        AND: [
          ...alertScope,
          { ...alertStatusFilterWhere("open"), OR: [{ title: search }, { description: search }] },
        ],
      },
      select: { id: true, title: true, description: true, severity: true, portalType: true },
      take: 5,
      orderBy: { createdAt: "desc" },
    }), "alerts"),

    safe(prisma.purchaseOrder.findMany({
      where: {
        ...scope,
        OR: [
          { poNumber: search },
        ],
        AND: [childContractScope, poLinesScope],
      },
      select: {
        id: true,
        poNumber: true,
        status: true,
        totalCost: true,
        vendor: { select: { name: true } },
      },
      take: 5,
      orderBy: { createdAt: "desc" },
    }), "purchaseOrders"),

    safe(prisma.invoice.findMany({
      where: {
        ...scope,
        OR: [
          { invoiceNumber: search },
        ],
        AND: [invoiceScope],
      },
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        totalInvoiceCost: true,
        vendor: { select: { name: true } },
      },
      take: 5,
      orderBy: { createdAt: "desc" },
    }), "invoices"),

    facilityId
      ? safe(prisma.reportSchedule.findMany({
          where: { facilityId },
          select: {
            id: true,
            reportType: true,
            frequency: true,
          },
          take: 25,
          orderBy: { updatedAt: "desc" },
        }), "reports")
      : Promise.resolve([]),

    safe(prisma.productCategory.findMany({
      where: {
        AND: [
          categoryVisibleWhere(facilityId ?? null),
          { OR: [{ name: search }, { description: search }] },
        ],
      },
      select: { id: true, name: true, description: true },
      take: 5,
      orderBy: { name: "asc" },
    }), "categories"),

    facilityId
      ? safe(prisma.cOGRecord.findMany({
          where: {
            facilityId,
            OR: [
              { vendorItemNo: search },
              { inventoryDescription: search },
              { manufacturerNo: search },
              { inventoryNumber: search },
            ],
          },
          select: {
            id: true,
            vendorItemNo: true,
            inventoryDescription: true,
            vendorName: true,
          },
          take: 5,
          orderBy: { transactionDate: "desc" },
          distinct: ["vendorItemNo"],
        }), "cogItems")
      : Promise.resolve([]),
  ])

  const vendorPrimaryContractIds =
    !facilityId && vendorId && contracts.length > 0
      ? new Set(
          (
            await safe(
              prisma.contract.findMany({
                where: {
                  AND: [
                    { id: { in: contracts.map((c) => c.id) } },
                    contractsPrimaryOwnedByVendor(vendorId, vendorDivisionIds),
                  ],
                },
                select: { id: true },
              }),
              "contractPrimaryOwnership",
            )
          ).map((c) => c.id),
        )
      : null

  return serialize({
    contracts: contracts.map((c) => {
      const financialsRestricted =
        vendorPrimaryContractIds !== null && !vendorPrimaryContractIds.has(c.id)
      return {
        id: c.id,
        name: c.name,
        description: displayContractNumber(c)
          ? `${c.vendor.name} - ${displayContractNumber(c)}`
          : c.vendor.name,
        href: financialsRestricted
          ? null
          : isVendorPortal
            ? `/vendor/contracts/${c.id}`
            : `/dashboard/contracts/${c.id}`,
        financialsRestricted,
        type: "contract" as const,
      }
    }),
    submissions: submissions.map((p) => {
      const portal = isVendorPortal ? "vendor" : "facility"
      return {
        id: p.id,
        name: p.contractName,
        description: pendingSubmissionSearchDescription(p, portal),
        href: pendingSubmissionSearchHref(p.id, portal),
        type: "submission" as const,
      }
    }),
    vendors: vendors.map((v) => ({
      id: v.id,
      name: v.displayName || v.name,
      description: v.division,
      href: isVendorPortal ? `/vendor/contracts` : `/dashboard/contracts?search=${encodeURIComponent(v.name)}`,
      type: "vendor" as const,
    })),
    alerts: alerts.map((a) => ({
      id: a.id,
      name: a.title,
      description: a.description,
      href: isVendorPortal ? `/vendor/alerts` : `/dashboard/alerts/${a.id}`,
      type: "alert" as const,
    })),
    purchaseOrders: purchaseOrders.map((po) => ({
      id: po.id,
      name: `PO ${po.poNumber}`,
      description: po.vendor.name,
      href: isVendorPortal ? `/vendor/purchase-orders` : `/dashboard/purchase-orders/${po.id}`,
      type: "purchase_order" as const,
    })),
    invoices: invoices.map((inv) => ({
      id: inv.id,
      name: `Invoice ${inv.invoiceNumber}`,
      description: inv.vendor.name,
      href: isVendorPortal
        ? `/vendor/invoices`
        : `/dashboard/invoice-validation/${inv.id}`,
      type: "invoice" as const,
    })),
    reports: reports
      .filter((r) =>
        `${r.reportType} ${r.frequency}`
          .toLowerCase()
          .includes(trimmed.toLowerCase()),
      )
      .slice(0, 5)
      .map((r) => ({
        id: r.id,
        name: r.reportType.replace(/_/g, " "),
        description: `${r.frequency.toLowerCase()} schedule`,
        href: isVendorPortal ? `/vendor/reports` : `/dashboard/reports`,
        type: "report" as const,
      })),
    categories: categories.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      href: isVendorPortal ? `/vendor/contracts` : `/dashboard/cog-data?category=${encodeURIComponent(c.name)}`,
      type: "category" as const,
    })),
    cogItems: cogItems.map((i) => ({
      id: i.id,
      name: i.vendorItemNo
        ? `${i.vendorItemNo} — ${i.inventoryDescription ?? ""}`.trim()
        : i.inventoryDescription ?? "(no description)",
      description: i.vendorName,
      href: `/dashboard/cog-data?search=${encodeURIComponent(i.vendorItemNo ?? "")}`,
      type: "cog_item" as const,
    })),
  })
}
