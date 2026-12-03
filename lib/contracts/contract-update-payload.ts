export type DerivedContractMetricField = "complianceRate" | "currentMarketShare"

export function contractUpdatePayload<
  T extends Partial<Record<DerivedContractMetricField, unknown>>,
>(values: T): Omit<T, DerivedContractMetricField> {
  const rest: Partial<T> = { ...values }
  delete rest.complianceRate
  delete rest.currentMarketShare
  return rest as Omit<T, DerivedContractMetricField>
}
