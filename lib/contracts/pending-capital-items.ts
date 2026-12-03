import type { UpdatePendingContractInput } from "@/lib/validators/pending-contracts"

type PendingCapitalItems = NonNullable<UpdatePendingContractInput["capitalLineItems"]>

function asItems(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(
    (r): r is Record<string, unknown> => r !== null && typeof r === "object" && !Array.isArray(r),
  )
}

export function storedCapitalItemsHaveCustomRows(raw: unknown): boolean {
  return asItems(raw).some((r) => Array.isArray(r.customRows) && r.customRows.length > 0)
}

export function withoutCustomRows(raw: unknown): PendingCapitalItems {
  return asItems(raw).map((r) => {
    const cadence = r.paymentCadence
    return {
      description: typeof r.description === "string" && r.description ? r.description : "Capital equipment",
      itemNumber: typeof r.itemNumber === "string" ? r.itemNumber : null,
      serialNumber: typeof r.serialNumber === "string" ? r.serialNumber : null,
      contractTotal: Number(r.contractTotal ?? 0),
      initialSales: Number(r.initialSales ?? 0),
      interestRate: r.interestRate == null ? null : Number(r.interestRate),
      termMonths: r.termMonths == null ? null : Number(r.termMonths),
      paymentType: "fixed" as const,
      paymentCadence:
        cadence === "quarterly" || cadence === "semi_annual" || cadence === "annual"
          ? cadence
          : ("monthly" as const),
    }
  })
}
