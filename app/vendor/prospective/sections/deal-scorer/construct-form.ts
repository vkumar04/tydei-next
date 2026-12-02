import type { DealConstruct } from "@/lib/prospective-analysis/blend-constructs"

export const NO_PROPOSAL = "__none__"
export const ALL_CATEGORIES = "__all__"

export interface ConstructForm {
  _uid: string
  benchmarkId: string | null
  productName: string
  category: string
  current: string
  floor: string
  target: string
  ask: string
  annualVolume: string
  rebatePercent: string
}

export function makeConstruct(seed?: Partial<ConstructForm>): ConstructForm {
  return {
    _uid: crypto.randomUUID(),
    benchmarkId: null,
    productName: "",
    category: "",
    current: "",
    floor: "",
    target: "",
    ask: "",
    annualVolume: "",
    rebatePercent: "0",
    ...seed,
  }
}

export function constructToDeal(c: ConstructForm): DealConstruct {
  return {
    current: Number(c.current || "0"),
    floor: Number(c.floor || "0"),
    target: Number(c.target || "0"),
    ask: Number(c.ask || "0"),
    annualVolume: Number(c.annualVolume || "0"),
    rebatePercent: Number(c.rebatePercent || "0"),
  }
}
