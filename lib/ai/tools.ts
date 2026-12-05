import { tool } from "ai"
import { z } from "zod"
import { prisma } from "@/lib/db"
import {
  CONTRACT_EXPIRING_WINDOW_DAYS,
  inForceContractWhere,
} from "@/lib/contracts/lifecycle-status"
import {
  contractsOwnedByVendor,
  contractsPrimaryOwnedByVendor,
} from "@/lib/actions/contracts-vendor-auth"
import { vendorAlertScope } from "@/lib/alerts/vendor-alert-scope"
import { insensitiveContains } from "@/lib/db/insensitive-equals"
import { loadFacilityAiContractPerformance } from "@/lib/ai/facility-contract-performance"
import { loadFacilityAiOptimizationSuggestions } from "@/lib/ai/facility-optimization-suggestions"
import { loadFacilityAiRebateTotals } from "@/lib/ai/facility-rebate-totals"
import { loadFacilityAiSpendAnalysis } from "@/lib/ai/facility-spend-analysis"
import { loadVendorAiContractPerformance } from "@/lib/ai/vendor-contract-performance"
import { loadContractsMatchedSpend } from "@/lib/contracts/contract-matched-spend"
import {
  AI_CONTRACT_LIST_LIMIT,
  AI_CONTRACT_LIST_MAX_WINDOW_DAYS,
  AI_CONTRACT_LIST_STATUSES,
  loadFacilityAiContractList,
  loadVendorAiContractList,
} from "@/lib/ai/contract-list"
import { AI_REBATE_TOTALS_WINDOWS } from "@/lib/ai/rebate-totals-core"
import { loadVendorAiRebateTotals } from "@/lib/ai/vendor-rebate-totals"

export type VendorChatToolContext = {
  vendorId: string
  userId: string
  divisionIds: string[] | undefined
}
export type FacilityChatToolContext = { facilityId: string; userId: string }

type ToolLogScope = { facilityId: string } | { vendorId: string }

export function toolLoadFailure(name: string): { error: string } {
  return { error: `${name} could not load this data. Try again, or open the page in the app.` }
}

const listContractsInputSchema = z.object({
  status: z
    .enum(AI_CONTRACT_LIST_STATUSES)
    .nullable()
    .describe(
      `Lifecycle status to filter on: active (in force, ending more than ${CONTRACT_EXPIRING_WINDOW_DAYS} days out), expiring (in force and ending within ${CONTRACT_EXPIRING_WINDOW_DAYS} days; a contract already marked expiring stays expiring even with more days left), expired, draft or pending; null for every status. For "ending in the next N days" use expiringWithinDays instead`,
    ),
  expiringWithinDays: z
    .number()
    .int()
    .min(0)
    .max(AI_CONTRACT_LIST_MAX_WINDOW_DAYS)
    .nullable()
    .describe(
      "Only in-force contracts whose expiration date is within this many days from today; null for no date filter",
    ),
})

const rebateTotalsInputSchema = z.object({
  window: z
    .enum(AI_REBATE_TOTALS_WINDOWS)
    .nullable()
    .describe("ytd for year to date, lifetime for all time; null for both"),
})

function guardToolExecute<I, O>(
  name: string,
  scope: ToolLogScope,
  run: (input: I) => Promise<O>,
): (input: I) => Promise<O | { error: string }> {
  return async (input) => {
    try {
      return await run(input)
    } catch (err) {
      const contractId =
        input && typeof input === "object" && "contractId" in input && typeof input.contractId === "string"
          ? input.contractId
          : null
      console.error(`[ai-tool:${name}]`, err, { ...scope, contractId })
      return toolLoadFailure(name)
    }
  }
}

export function buildVendorChatTools(ctx: VendorChatToolContext) {
  const vendorScope = { vendorId: ctx.vendorId }
  return {
    getContractPerformance: tool({
      description:
        "Get a contract's earned, collected and outstanding rebates (from the rebate ledger) and its open evaluation period: contract-tagged purchases so far, current tier, spend to the next payable tier and the projected rebate. Must be your vendor's contract.",
      inputSchema: z.object({
        contractId: z.string().describe("The contract ID to analyze"),
      }),
      execute: guardToolExecute("getContractPerformance", vendorScope, async ({ contractId }) => {
        const performance = await loadVendorAiContractPerformance(
          contractId,
          ctx.vendorId,
          ctx.divisionIds,
        )
        if (!performance) return { error: "Contract not found" }
        return performance
      }),
    }),

    getMarketShareAnalysis: tool({
      description:
        "Get the matched spend year to date, in dollars, on your in-force contracts anchored at a facility you have a relationship with, by contract and category. Each contract's spend is counted across every facility that participates in it, not only the one you name. This is contract spend, not market share: market share on the vendor portal means share in your categories (your sales over all vendors' spend in the categories you sell, at the facilities you sell to), shown on the Market Share page.",
      inputSchema: z.object({
        facilityId: z
          .string()
          .describe("The facility ID where you have an existing contract"),
      }),
      execute: guardToolExecute("getMarketShareAnalysis", vendorScope, async ({ facilityId }) => {
        const hasRel = await prisma.contract.count({
          where: {
            AND: [contractsOwnedByVendor(ctx.vendorId, ctx.divisionIds), { facilityId }],
          },
        })
        if (hasRel === 0) {
          return { error: "No relationship with that facility" }
        }

        const asOf = new Date()
        const from = new Date(Date.UTC(asOf.getUTCFullYear(), 0, 1))
        const contracts = await prisma.contract.findMany({
          where: {
            AND: [
              contractsPrimaryOwnedByVendor(ctx.vendorId, ctx.divisionIds),
              { facilityId },
              inForceContractWhere(),
            ],
          },
          select: {
            id: true,
            name: true,
            facilityId: true,
            contractFacilities: { select: { facilityId: true } },
            productCategory: { select: { name: true } },
          },
        })
        const spendById = await loadContractsMatchedSpend(contracts, { from, to: asOf })
        const categories = contracts.map((c) => ({
          contractId: c.id,
          contract: c.name,
          category: c.productCategory?.name ?? "Uncategorized",
          spend: spendById.get(c.id) ?? 0,
        }))

        return {
          basis: `Matched contract spend from ${from.toISOString().slice(0, 10)} to today, across each contract's participating facilities. Not market share; for share in your categories see the Market Share page.`,
          contractCount: contracts.length,
          totalSpend: categories.reduce((sum, c) => sum + c.spend, 0),
          categories,
        }
      }),
    }),

    getRebateProjection: tool({
      description:
        "Get the projected rebate for a contract's open evaluation period, its current tier, and the spend to the next tier that adds payable rebate (must be your vendor's contract)",
      inputSchema: z.object({
        contractId: z.string().describe("The contract ID"),
      }),
      execute: guardToolExecute("getRebateProjection", vendorScope, async ({ contractId }) => {
        const performance = await loadVendorAiContractPerformance(
          contractId,
          ctx.vendorId,
          ctx.divisionIds,
        )
        if (!performance) return { error: "Contract not found" }
        const open = performance.openPeriod
        if (!open) {
          if (performance.projectedOpenPeriodRebate == null) {
            return {
              error: "No open evaluation period for this contract",
              rebateEarned: performance.rebateEarned,
            }
          }
          return {
            projectedRebate: performance.projectedOpenPeriodRebate,
            projectionLabel: performance.projectionLabel,
            rebateEarned: performance.rebateEarned,
          }
        }
        return {
          projectedRebate: performance.projectedOpenPeriodRebate,
          projectionLabel: performance.projectionLabel,
          periodStart: open.periodStart,
          periodEnd: open.periodEnd,
          currentSpend: open.currentSpend,
          currentTierNumber: open.currentTier,
          nextTierNumber: open.nextTierNumber,
          nextTierSpendMin: open.nextTierThreshold,
          spendToNextTier: open.spendToNextTier,
          additionalRebateAtNextTier: open.additionalRebateAtNextTier,
          noPayableStepReason: open.noPayableStepReason,
          tierDipNote: open.tierDipNote,
          monthsToNextTier: open.monthsToNextTier,
          reachableThisPeriod: open.reachableThisPeriod,
          reachJudgeable: open.reachJudgeable,
          rebateEarned: performance.rebateEarned,
        }
      }),
    }),

    listContracts: tool({
      description:
        `List your vendor's contracts (where you are the primary vendor, in the divisions you can see) with facility, lifecycle status, effective and expiration dates and days left, soonest expiration first. Filter by lifecycle status and/or by expiration within a number of days. Returns at most ${AI_CONTRACT_LIST_LIMIT} contracts plus totalMatching, so use totalMatching for counts. Each row has its contractId for getContractPerformance.`,
      inputSchema: listContractsInputSchema,
      execute: guardToolExecute("listContracts", vendorScope, async ({ status, expiringWithinDays }) =>
        loadVendorAiContractList(ctx.vendorId, ctx.divisionIds, {
          status: status ?? null,
          expiringWithinDays: expiringWithinDays ?? null,
        })),
    }),

    getPortfolioRebateTotals: tool({
      description:
        "Get your vendor's total rebates across all your contracts (where you are the primary vendor, in the divisions you can see), year to date and/or lifetime: earned, collected on those earned rebates, outstanding and cash received, from the rebate ledger. Includes the top contracts and their contract IDs",
      inputSchema: rebateTotalsInputSchema,
      execute: guardToolExecute("getPortfolioRebateTotals", vendorScope, async ({ window }) =>
        loadVendorAiRebateTotals(ctx.vendorId, ctx.divisionIds, new Date(), window ?? null)),
    }),

    getAlertsSummary: tool({
      description:
        "Get a summary of active alerts for your vendor's contracts",
      inputSchema: z.object({}),
      execute: guardToolExecute("getAlertsSummary", vendorScope, async () => {
        const alerts = await prisma.alert.findMany({
          where: {
            AND: [...vendorAlertScope(ctx.vendorId, ctx.divisionIds), { status: "new_alert" }],
          },
          orderBy: { createdAt: "desc" },
          take: 50,
          include: {
            contract: { select: { name: true } },
            vendor: { select: { name: true } },
          },
        })

        const byType: Record<string, number> = {}
        const bySeverity: Record<string, number> = {}
        for (const a of alerts) {
          byType[a.alertType] = (byType[a.alertType] ?? 0) + 1
          bySeverity[a.severity] = (bySeverity[a.severity] ?? 0) + 1
        }

        return {
          totalActive: alerts.length,
          byType,
          bySeverity,
          topAlerts: alerts.slice(0, 5).map((a) => ({
            type: a.alertType,
            severity: a.severity,
            title: a.title,
            description: a.description,
            vendor: a.vendor?.name ?? null,
            contract: a.contract?.name ?? null,
            createdAt: a.createdAt.toISOString(),
          })),
        }
      }),
    }),

    calculateProspectiveRebate: prospectiveRebateTool(),
  }
}

export function buildFacilityChatTools(ctx: FacilityChatToolContext) {
  const facilityScope = { facilityId: ctx.facilityId }
  return {
    getContractPerformance: tool({
      description:
        "Get one contract's earned, collected and outstanding rebates from the rebate ledger, across the whole contract (every participating facility), and the projected rebate and next payable tier for its open evaluation period, for a contract at your facility",
      inputSchema: z.object({
        contractId: z.string().describe("The contract ID to analyze"),
      }),
      execute: guardToolExecute("getContractPerformance", facilityScope, async ({ contractId }) => {
        const performance = await loadFacilityAiContractPerformance(contractId, ctx.facilityId)
        if (!performance) return { error: "Contract not found" }
        return performance
      }),
    }),

    getSpendAnalysis: tool({
      description:
        "Get matched contract spend for your facility's contracts within a date range, by vendor, by category and per contract (with contract IDs)",
      inputSchema: z.object({
        startDate: z.string().describe("Start date YYYY-MM-DD"),
        endDate: z.string().describe("End date YYYY-MM-DD"),
      }),
      execute: guardToolExecute("getSpendAnalysis", facilityScope, async ({ startDate, endDate }) =>
        loadFacilityAiSpendAnalysis(ctx.facilityId, startDate, endDate)),
    }),

    getRebateTotals: tool({
      description:
        "Get your facility's total rebates across all contracts, year to date and/or lifetime: earned, collected on those earned rebates, outstanding and cash received, from the rebate ledger (the dashboard's figures). Counts only rebates recorded for your facility, so a shared contract's figures here can be lower than getContractPerformance, which covers the whole contract. Includes the top contracts and their contract IDs",
      inputSchema: rebateTotalsInputSchema,
      execute: guardToolExecute("getRebateTotals", facilityScope, async ({ window }) =>
        loadFacilityAiRebateTotals(ctx.facilityId, new Date(), window ?? null)),
    }),

    listContracts: tool({
      description:
        `List the contracts your facility owns or participates in, with vendor, lifecycle status, effective and expiration dates and days left, soonest expiration first. Filter by lifecycle status and/or by expiration within a number of days. Returns at most ${AI_CONTRACT_LIST_LIMIT} contracts plus totalMatching, so use totalMatching for counts. Each row has its contractId for getContractPerformance.`,
      inputSchema: listContractsInputSchema,
      execute: guardToolExecute("listContracts", facilityScope, async ({ status, expiringWithinDays }) =>
        loadFacilityAiContractList(ctx.facilityId, {
          status: status ?? null,
          expiringWithinDays: expiringWithinDays ?? null,
        })),
    }),

    getRebateProjection: tool({
      description:
        "Get the projected rebate for a contract's open evaluation period, its current tier and the spend to the next tier that adds payable rebate (must be a contract at your facility)",
      inputSchema: z.object({
        contractId: z.string().describe("The contract ID"),
      }),
      execute: guardToolExecute("getRebateProjection", facilityScope, async ({ contractId }) => {
        const performance = await loadFacilityAiContractPerformance(contractId, ctx.facilityId)
        if (!performance) return { error: "Contract not found" }
        const lead =
          performance.openPeriods.find((t) => t.nextTierNumber != null) ??
          performance.openPeriods[0] ??
          null
        if (!lead) {
          if (performance.projectedOpenPeriodRebate == null) {
            return {
              error: "No open evaluation period for this contract",
              rebateEarned: performance.rebateEarned,
            }
          }
          return {
            projectedRebate: performance.projectedOpenPeriodRebate,
            projectionLabel: performance.projectionLabel,
            rebateEarned: performance.rebateEarned,
            terms: [],
          }
        }
        return {
          projectedRebate: performance.projectedOpenPeriodRebate,
          projectionLabel: performance.projectionLabel,
          periodStart: lead.periodStart,
          periodEnd: lead.periodEnd,
          currentSpend: lead.tierSpend,
          currentTierNumber: lead.currentTier,
          nextTierNumber: lead.nextTierNumber,
          nextTierSpendMin: lead.nextTierSpendMin,
          spendToNextTier: lead.spendToNextTier,
          additionalRebateAtNextTier: lead.additionalRebateAtNextTier,
          noPayableStepReason: lead.noPayableStepReason,
          rebateEarned: performance.rebateEarned,
          terms: performance.openPeriods,
        }
      }),
    }),

    getSurgeonPerformance: tool({
      description:
        "Get surgeon-level performance metrics (case volume, total spend, margin, compliance) for your facility, optionally scoped to a specific surgeon name",
      inputSchema: z.object({
        surgeonName: z
          .string()
          .nullable()
          .describe("Optional surgeon name to scope to one surgeon"),
      }),
      execute: guardToolExecute("getSurgeonPerformance", facilityScope, async ({ surgeonName }) => {
        const rows = await prisma.surgeonUsage.findMany({
          where: {
            facilityId: ctx.facilityId,
            ...(surgeonName ? { surgeonName: insensitiveContains(surgeonName) } : {}),
          },
          orderBy: { periodStart: "desc" },
          take: 50,
        })

        if (rows.length === 0) {
          return {
            surgeonName: surgeonName ?? "All Surgeons",
            caseVolume: 0,
            totalSpend: 0,
            complianceRate: 0,
            note: "No surgeon usage records found for this facility.",
          }
        }

        const totalSpend = rows.reduce(
          (sum, r) => sum + Number(r.usageAmount),
          0
        )
        const caseVolume = rows.reduce((sum, r) => sum + r.caseCount, 0)
        const avgCompliance =
          rows.reduce((sum, r) => sum + Number(r.complianceRate), 0) / rows.length

        return {
          surgeonName: surgeonName ?? "All Surgeons",
          caseVolume,
          totalSpend,
          complianceRate: Math.round(avgCompliance * 10) / 10,
          recentPeriods: rows.slice(0, 5).map((r) => ({
            surgeon: r.surgeonName,
            start: r.periodStart.toISOString().slice(0, 10),
            end: r.periodEnd.toISOString().slice(0, 10),
            cases: r.caseCount,
            spend: Number(r.usageAmount),
            compliance: Number(r.complianceRate),
          })),
        }
      }),
    }),

    getAlertsSummary: tool({
      description:
        "Get a summary of active alerts for your facility, including a breakdown by type and severity",
      inputSchema: z.object({}),
      execute: guardToolExecute("getAlertsSummary", facilityScope, async () => {
        const alerts = await prisma.alert.findMany({
          where: {
            OR: [
              { facilityId: ctx.facilityId },
              { contract: { facilityId: ctx.facilityId } },
            ],
            portalType: "facility",
            status: "new_alert",
          },
          orderBy: { createdAt: "desc" },
          take: 50,
          include: {
            contract: { select: { name: true } },
            vendor: { select: { name: true } },
          },
        })

        const byType: Record<string, number> = {}
        const bySeverity: Record<string, number> = {}
        for (const a of alerts) {
          byType[a.alertType] = (byType[a.alertType] ?? 0) + 1
          bySeverity[a.severity] = (bySeverity[a.severity] ?? 0) + 1
        }

        return {
          totalActive: alerts.length,
          byType,
          bySeverity,
          topAlerts: alerts.slice(0, 5).map((a) => ({
            type: a.alertType,
            severity: a.severity,
            title: a.title,
            description: a.description,
            vendor: a.vendor?.name ?? null,
            contract: a.contract?.name ?? null,
            createdAt: a.createdAt.toISOString(),
          })),
        }
      }),
    }),

    getOptimizationSuggestions: tool({
      description:
        "Get rebate optimization suggestions for your facility from the rebate optimizer: for each in-force contract term, the open period's spend in scope so far, the spend to the next tier that adds payable rebate and the additional rebate it would add, with contract IDs",
      inputSchema: z.object({}),
      execute: guardToolExecute("getOptimizationSuggestions", facilityScope, async () => loadFacilityAiOptimizationSuggestions(ctx.facilityId)),
    }),

    calculateProspectiveRebate: prospectiveRebateTool(),
  }
}

function prospectiveRebateTool() {
  return tool({
    description:
      "Calculate projected rebates for a prospective contract scenario, returning a yearly breakdown and totals",
    inputSchema: z.object({
      annualSpend: z.number().min(0).max(1e12).describe("Expected annual spend in dollars"),
      rebateRate: z.number().min(0).max(100).describe("Rebate percentage (e.g., 3 for 3%)"),
      contractYears: z
        .number()
        .int()
        .min(1)
        .max(30)
        .describe("Contract length in years (e.g., 3)"),
      growthRate: z
        .number()
        .min(-100)
        .max(100)
        .nullable()
        .describe("Annual growth rate as a percentage; null for no growth"),
    }),
    execute: async ({ annualSpend, rebateRate, contractYears, growthRate }) => {
      const growth = growthRate ?? 0
      let totalRebate = 0
      const yearlyBreakdown: Array<{
        year: number
        spend: number
        rebate: number
      }> = []

      for (let year = 1; year <= contractYears; year++) {
        const yearSpend =
          annualSpend * Math.pow(1 + growth / 100, year - 1)
        const yearRebate = yearSpend * (rebateRate / 100)
        totalRebate += yearRebate
        yearlyBreakdown.push({
          year,
          spend: Math.round(yearSpend),
          rebate: Math.round(yearRebate),
        })
      }

      return {
        totalProjectedRebate: Math.round(totalRebate),
        yearlyBreakdown,
        averageAnnualRebate: Math.round(totalRebate / contractYears),
      }
    },
  })
}
