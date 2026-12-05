"use server"

import { unstable_rethrow } from "next/navigation"
import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import { failAction, UserFacingError, type ActionFailure } from "@/lib/action-result"
import {
  vendorArtifactDivisionWhere,
  vendorArtifactVisibleWhere,
} from "@/lib/divisions/vendor-artifact-scope"
import { toEngineRebateUnits } from "@/lib/rebates/calculate"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { annualizePeriodCap } from "@/lib/contracts/rebate-accrual-schedule"
import type { AccrualTier } from "@/lib/contracts/rebate-accrual-schedule"
import {
  contractDcfLinkInputSchema,
  dividendProposalPayloadSchema,
} from "@/lib/validators/dividend-proposals"
import type { DividendProposalPayload } from "@/lib/validators/dividend-proposals"
import { resolveDividendProposalSummary } from "@/lib/financial-analysis/dividend-proposal-summary"
import type { DividendVerdict } from "@/lib/financial-analysis/proforma-pnl"

export interface LinkedDcfProposal {
  id: string
  name: string
  facilityLabel: string
  verdict: DividendVerdict | null
  payload: DividendProposalPayload
}

export interface ContractRebateLadder {
  tiers: AccrualTier[]
  rebateMethod: "cumulative" | "marginal"
  boundaryRule: "exclusive" | "inclusive"
  termName: string | null
  spendBaseline: number | null
  growthOnly: boolean
  annualSpendCap: number | null
}

export interface ContractDcfBundle {
  linked: LinkedDcfProposal[]
  ladder: ContractRebateLadder | null
  baseAnnualSpend: number
}

async function assertContractVisible(
  contractId: string,
  vendorId: string,
  divisionIds: string[] | undefined,
) {
  const contract = await prisma.contract.findFirst({
    where: primaryContractOwnershipWhereVendor(contractId, vendorId, divisionIds),
    select: { id: true },
  })
  if (!contract) throw new UserFacingError("Contract not found")
  return contract
}

export async function getContractDcfBundle(
  contractIdInput: string,
): Promise<ContractDcfBundle> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const contractId =
    contractDcfLinkInputSchema.shape.contractId.parse(contractIdInput)
  await assertContractVisible(contractId, vendor.id, divisionIds)

  const contract = await prisma.contract.findFirst({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
    select: {
      totalValue: true,
      annualValue: true,
      effectiveDate: true,
      expirationDate: true,
      terms: {
        select: {
          termName: true,
          termType: true,
          rebateMethod: true,
          boundaryRule: true,
          evaluationPeriod: true,
          spendBaseline: true,
          growthOnly: true,
          periodCap: true,
          tiers: {
            select: {
              tierNumber: true,
              spendMin: true,
              spendMax: true,
              rebateValue: true,
              rebateType: true,
            },
            orderBy: { tierNumber: "asc" },
          },
        },
        orderBy: { createdAt: "asc" },
      },
      dcfLinks: {
        where: {
          vendorId: vendor.id,
          proposal: vendorArtifactVisibleWhere(vendor.id, divisionIds),
        },
        select: {
          proposal: {
            select: {
              id: true,
              name: true,
              facilityLabel: true,
              payload: true,
            },
          },
        },
      },
    },
  })
  if (!contract) throw new Error("Contract not found")

  const linked: LinkedDcfProposal[] = []
  for (const l of contract.dcfLinks) {
    const parsed = dividendProposalPayloadSchema.safeParse(l.proposal.payload)
    if (!parsed.success) {
      console.error("[getContractDcfBundle] stale proposal payload", {
        vendorId: vendor.id,
        proposalId: l.proposal.id,
      })
      continue
    }
    linked.push({
      id: l.proposal.id,
      name: l.proposal.name,
      facilityLabel: l.proposal.facilityLabel,
      verdict: resolveDividendProposalSummary(parsed.data)?.verdict ?? null,
      payload: parsed.data,
    })
  }

  const termStart = new Date(contract.effectiveDate).getTime()
  const termEnd = new Date(contract.expirationDate).getTime()
  const termYears =
    termEnd > termStart
      ? (termEnd - termStart) / (1000 * 60 * 60 * 24 * 365.25)
      : 1

  let ladder: ContractRebateLadder | null = null
  for (const term of contract.terms) {
    const shaped = {
      termType: term.termType,
      tiers: term.tiers.map((t) => ({ rebateValue: t.rebateValue })),
    }
    if (!hasSpendDollarTierLadder(shaped)) continue

    const tiers: AccrualTier[] = term.tiers.map((t) => {
      const units = toEngineRebateUnits(t.rebateValue, t.rebateType)
      return {
        spendMin: Number(t.spendMin),
        spendMax: t.spendMax === null ? null : Number(t.spendMax),
        rebateValue: units.rebateValue,
        fixedRebateAmount: units.fixedRebateAmount,
      }
    })

    const payable = tiers.some(
      (t) => t.rebateValue > 0 || (t.fixedRebateAmount ?? 0) > 0,
    )
    if (!payable) continue

    ladder = {
      tiers,
      rebateMethod: term.rebateMethod === "marginal" ? "marginal" : "cumulative",
      boundaryRule: term.boundaryRule === "inclusive" ? "inclusive" : "exclusive",
      termName: term.termName ?? null,
      spendBaseline: term.spendBaseline == null ? null : Number(term.spendBaseline),
      growthOnly: term.growthOnly ?? false,
      annualSpendCap: annualizePeriodCap(
        term.periodCap == null ? null : Number(term.periodCap),
        term.evaluationPeriod,
        termYears,
      ),
    }
    break
  }

  const annual = Number(contract.annualValue)
  let baseAnnualSpend = annual
  if (!(baseAnnualSpend > 0)) {
    const total = Number(contract.totalValue)
    baseAnnualSpend = termYears > 0 && total > 0 ? total / termYears : 0
  }

  return serialize({ linked, ladder, baseAnnualSpend })
}

export async function linkDcfProposalToContract(input: {
  contractId: string
  proposalId: string
}): Promise<void | ActionFailure> {
  const { vendor, user, divisionIds } = await requireVendorDivisionScope()
  let contractId: string | undefined
  try {
    await requireCanMutate()
    const parsed = contractDcfLinkInputSchema.parse(input)
    contractId = parsed.contractId
    const { proposalId } = parsed
    await assertContractVisible(parsed.contractId, vendor.id, divisionIds)

    const proposal = await prisma.dividendProposal.findFirst({
      where: { id: proposalId, vendorId: vendor.id, ...vendorArtifactDivisionWhere(divisionIds) },
      select: { id: true },
    })
    if (!proposal) throw new UserFacingError("Proposal not found")

    await prisma.contractDcfLink.upsert({
      where: { contractId_proposalId: { contractId: parsed.contractId, proposalId: proposal.id } },
      create: {
        vendorId: vendor.id,
        contractId: parsed.contractId,
        proposalId: proposal.id,
        createdBy: user.id,
      },
      update: {},
    })
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[linkDcfProposalToContract]", err, "Failed to link the proposal", {
      vendorId: vendor.id,
      contractId,
    })
  }
}

export async function unlinkDcfProposalFromContract(input: {
  contractId: string
  proposalId: string
}): Promise<void | ActionFailure> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  let contractId: string | undefined
  try {
    await requireCanMutate()
    const parsed = contractDcfLinkInputSchema.parse(input)
    contractId = parsed.contractId
    await assertContractVisible(parsed.contractId, vendor.id, divisionIds)
    await prisma.contractDcfLink.deleteMany({
      where: {
        vendorId: vendor.id,
        contractId: parsed.contractId,
        proposalId: parsed.proposalId,
        proposal: vendorArtifactVisibleWhere(vendor.id, divisionIds),
      },
    })
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[unlinkDcfProposalFromContract]", err, "Failed to unlink the proposal", {
      vendorId: vendor.id,
      contractId,
    })
  }
}
