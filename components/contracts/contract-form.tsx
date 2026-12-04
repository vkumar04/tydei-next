"use client"

import { useId, useState, useEffect, useMemo } from "react"
import { useWatch, type UseFormReturn } from "react-hook-form"
import type { CreateContractInput } from "@/lib/validators/contracts"
import { getVendorCOGSpend } from "@/lib/actions/cog-records"
import { getContracts } from "@/lib/actions/contracts/list"
import { computeContractMetrics } from "@/lib/actions/contracts/derived-metrics"
import { getFacilities } from "@/lib/actions/facilities"
import { getVendors } from "@/lib/actions/vendors"
import { FacilityMultiSelect } from "@/components/contracts/facility-multi-select"
import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { Check, ChevronDown, Link2, X } from "lucide-react"
import { GroupedVendorPicker } from "@/components/contracts/grouped-vendor-picker"
import { Field } from "@/components/shared/forms/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { computeContractYears } from "@/lib/contracts/term-years"
import { formatDateRange } from "@/lib/formatting"
import { BasicInformationCard } from "@/components/contracts/_form/_basic-information-card"
import { ContractDatesCard } from "@/components/contracts/_form/_contract-dates-card"
import { roundToCents } from "@/lib/money/round"

interface VendorOption {
  id: string
  name: string
  displayName: string | null
}

interface CategoryOption {
  id: string
  name: string
  mapsTo?: string
}

const NO_CATEGORY_IDS: string[] = []

interface MsbcUiRow {
  _uid: string
  category: string
  commitmentPct: number
}

export const CONTRACT_LINK_PAGE_SIZE = 25

export function contractLinkQueryArgs(search: string): {
  search?: string
  pageSize: number
} {
  const trimmed = search.trim()
  return {
    ...(trimmed ? { search: trimmed } : {}),
    pageSize: CONTRACT_LINK_PAGE_SIZE,
  }
}

export function contractLinkCapNotice(
  loaded: number,
  total: number,
  search: string,
): string | null {
  if (total <= loaded) return null
  const scope = search.trim() ? "matching contracts" : "contracts"
  return (
    `Showing ${loaded} of ${total} ${scope}, most recently updated first. ` +
    `Type above to reach the other ${total - loaded} — search runs across ` +
    `every contract, not just this list.`
  )
}

export interface ContractMetricsScope {
  cogRowsOnContract: number
  cogRowsTotal: number
  vendorSpendInCategories: number
  totalSpendInCategories: number
  windowStart: string
  windowEnd: string
}

export function describeComplianceScope(m: ContractMetricsScope): string {
  return (
    `From ${m.cogRowsOnContract.toLocaleString()} of ` +
    `${m.cogRowsTotal.toLocaleString()} COG rows for this vendor in the ` +
    `contract's categories, ${formatDateRange(m.windowStart, m.windowEnd)}`
  )
}

export function describeMarketShareScope(
  m: ContractMetricsScope,
): string | null {
  if (!(m.totalSpendInCategories > 0)) return null
  return (
    `Vendor $${Math.round(m.vendorSpendInCategories).toLocaleString()} of ` +
    `$${Math.round(m.totalSpendInCategories).toLocaleString()} spent by all ` +
    `vendors in those categories at this facility, ` +
    `${formatDateRange(m.windowStart, m.windowEnd)}`
  )
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

interface ContractFormProps {
  form: UseFormReturn<CreateContractInput>
  vendors: VendorOption[]
  categories: CategoryOption[]
  onCreateCategory?: (name: string) => Promise<{ id: string; name: string }>
  contractId?: string
  listPriceHint?: string | null
}

export function ContractFormBasicInfo({
  form,
  vendors,
  categories,
  onCreateCategory,
  contractId,
  listPriceHint,
}: ContractFormProps) {
  const { setValue, control } = form
  const multiFacilitySwitchId = useId()
  const groupedSwitchId = useId()

  const vendorId = useWatch({ control, name: "vendorId" })
  const totalValue = useWatch({ control, name: "totalValue" })
  const contractType = useWatch({ control, name: "contractType" })
  const selectedCategoryIds =
    useWatch({ control, name: "categoryIds" }) ?? NO_CATEGORY_IDS
  const isMultiFacility = useWatch({ control, name: "isMultiFacility" })
  const isGrouped = useWatch({ control, name: "isGrouped" })
  const facilityId = useWatch({ control, name: "facilityId" })
  const additionalFacilityIds =
    useWatch({ control, name: "additionalFacilityIds" }) ?? []
  const annualValue = useWatch({ control, name: "annualValue" })
  const rawMsbcRows =
    useWatch({ control, name: "marketShareCommitmentByCategory" }) ?? []
  useEffect(() => {
    if (rawMsbcRows.length === 0) return
    const rows = rawMsbcRows as MsbcUiRow[]
    if (rows.every((r) => typeof r._uid === "string" && r._uid)) return
    setValue(
      "marketShareCommitmentByCategory",
      rows.map((r) =>
        typeof r._uid === "string" && r._uid
          ? r
          : { ...r, _uid: crypto.randomUUID() },
      ) as CreateContractInput["marketShareCommitmentByCategory"],
      { shouldDirty: false },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawMsbcRows, setValue])
  const msbcRows = rawMsbcRows as MsbcUiRow[]
  const setMsbcRows = (next: MsbcUiRow[] | null) => {
    setValue(
      "marketShareCommitmentByCategory",
      (next && next.length > 0
        ? next
        : null) as CreateContractInput["marketShareCommitmentByCategory"],
      { shouldDirty: true },
    )
  }
  const updateMsbcRow = (
    uid: string,
    patch: Partial<{ category: string; commitmentPct: number }>,
  ) => {
    setMsbcRows(
      msbcRows.map((row) => (row._uid === uid ? { ...row, ...patch } : row)),
    )
  }
  const addMsbcRow = () => {
    setMsbcRows([
      ...msbcRows,
      { _uid: crypto.randomUUID(), category: "", commitmentPct: 0 },
    ])
  }
  const removeMsbcRow = (uid: string) => {
    setMsbcRows(msbcRows.filter((row) => row._uid !== uid))
  }
  const [cogAutoFilledFor, setCogAutoFilledFor] = useState<string | null>(null)
  const cogAutoFilled = !!vendorId && cogAutoFilledFor === vendorId
  const [linkedContract, setLinkedContract] = useState<{
    id: string
    name: string
  } | null>(null)
  const [linkPickerOpen, setLinkPickerOpen] = useState(false)
  const [linkSearch, setLinkSearch] = useState("")
  const linkSearchTerm = useDebouncedValue(linkSearch, 250)
  const additionalVendorIds =
    useWatch({ control, name: "additionalVendorIds" }) ?? []
  const setAdditionalVendorIds = (next: string[]) =>
    setValue("additionalVendorIds", next, { shouldDirty: true })

  const { data: liveVendorsData } = useQuery({
    queryKey: queryKeys.vendors.all,
    queryFn: () => getVendors(),
    initialData: vendors,
  })

  const { data: allFacilities } = useQuery({
    queryKey: queryKeys.facilities.list({ linkableFor: contractId ?? null }),
    queryFn: () => getFacilities({ contractId }),
    enabled: isMultiFacility === true,
  })
  const liveVendors = useMemo<VendorOption[]>(
    () => (liveVendorsData ?? vendors) as VendorOption[],
    [liveVendorsData, vendors],
  )

  const { data: contractsData, isFetching: linkOptionsFetching } = useQuery({
    queryKey: [...queryKeys.contracts.linkOptions(), linkSearchTerm],
    queryFn: () => getContracts(contractLinkQueryArgs(linkSearchTerm)),
    enabled: contractType === "capital",
    placeholderData: (prev) => prev,
  })
  const linkOptions = contractsData?.contracts ?? []
  const linkTotal = contractsData?.total ?? 0
  const linkCapNotice = contractLinkCapNotice(
    linkOptions.length,
    linkTotal,
    linkSearchTerm,
  )

  useEffect(() => {
    if (!vendorId) return
    let cancelled = false
    getVendorCOGSpend(vendorId)
      .then((spend) => {
        if (cancelled) return
        const current = form.getValues("totalValue")
        if ((!current || current === 0) && spend > 0) {
          setValue("totalValue", spend)
          setCogAutoFilledFor(vendorId)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [vendorId, form, setValue])

  const effectiveDateStr = useWatch({ control, name: "effectiveDate" })
  const expirationDateStr = useWatch({ control, name: "expirationDate" })

  const selectedCategoryNames = useMemo(
    () =>
      selectedCategoryIds
        .map((id) => categories.find((c) => c.id === id)?.name)
        .filter((name): name is string => Boolean(name)),
    [selectedCategoryIds, categories],
  )
  const metricsQuery = useQuery({
    queryKey: contractId
      ? queryKeys.contracts.derivedMetricsForContract(contractId)
      : queryKeys.contracts.derivedMetrics(
          vendorId,
          [...selectedCategoryNames].sort(),
          effectiveDateStr,
          expirationDateStr,
        ),
    queryFn: () =>
      contractId
        ? computeContractMetrics({ contractId })
        : computeContractMetrics({
            vendorId: vendorId!,
            productCategories: selectedCategoryNames,
            effectiveDate: effectiveDateStr || undefined,
            expirationDate: expirationDateStr || undefined,
          }),
    enabled: contractId
      ? true
      : !!vendorId && selectedCategoryNames.length > 0,
    staleTime: 60_000,
  })

  useEffect(() => {
    if (contractId) return
    if (metricsQuery.data) {
      setValue("complianceRate", metricsQuery.data.complianceRate ?? null, {
        shouldDirty: false,
      })
      setValue(
        "currentMarketShare",
        metricsQuery.data.currentMarketShare ?? null,
        { shouldDirty: false },
      )
    }
  }, [contractId, metricsQuery.data, setValue])

  useEffect(() => {
    if (!totalValue || totalValue === 0) {
      setValue("annualValue", 0, { shouldDirty: false })
      return
    }
    if (!effectiveDateStr || !expirationDateStr) return
    const years = computeContractYears(effectiveDateStr, expirationDateStr)
    setValue(
      "annualValue",
      roundToCents(totalValue / years),
      { shouldDirty: false },
    )
  }, [totalValue, effectiveDateStr, expirationDateStr, setValue])

  const { register, formState: { errors } } = form

  return (
    <div className="space-y-6">
      <BasicInformationCard
        form={form}
        vendors={vendors}
        categories={categories}
        onCreateCategory={onCreateCategory}
      />

      <ContractDatesCard form={form} />

      {contractType === "grouped" && (
        <Card className="border-primary/20 bg-primary/5">
          <CardHeader>
            <CardTitle className="text-sm">Group Contract Settings</CardTitle>
            <CardDescription>GPO affiliation for this group contract</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Field label="GPO Affiliation">
              <Input
                {...register("gpoAffiliation")}
                placeholder="e.g., Vizient, Premier, HealthTrust"
              />
            </Field>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Multi-facility contract</CardTitle>
          <CardDescription>
            Enable to apply this contract to additional facilities.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            <Switch
              id={multiFacilitySwitchId}
              checked={isMultiFacility ?? false}
              onCheckedChange={(v) => setValue("isMultiFacility", v)}
            />
            <Label htmlFor={multiFacilitySwitchId}>Multi-facility contract</Label>
          </div>
          {isMultiFacility && (
            <Field label="Additional facilities">
              <FacilityMultiSelect
                facilities={(allFacilities ?? []).filter(
                  (f) => f.id !== facilityId,
                )}
                selected={additionalFacilityIds}
                onChange={(ids) =>
                  setValue("additionalFacilityIds", ids)
                }
              />
            </Field>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Grouped contract (multi-vendor)</CardTitle>
          <CardDescription>
            Enable to select additional vendors participating in this group
            contract.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            <Switch
              id={groupedSwitchId}
              checked={isGrouped ?? false}
              onCheckedChange={(v) => setValue("isGrouped", v)}
            />
            <Label htmlFor={groupedSwitchId}>Grouped contract</Label>
          </div>

          {isGrouped && (
            <Field label="Additional vendors in this group">
              <GroupedVendorPicker
                availableVendors={liveVendors.filter(
                  (v) => v.id !== vendorId,
                )}
                selected={additionalVendorIds}
                onChange={setAdditionalVendorIds}
              />
            </Field>
          )}
        </CardContent>
      </Card>

      {contractType === "capital" && (
        <Card className="border-primary/20 bg-primary/5">
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <Link2 className="h-4 w-4" />
              Linked Contract
            </CardTitle>
            <CardDescription>
              Link this capital equipment contract to an existing contract.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Field label="Related Contract">
              <div className="flex gap-2">
                <div className="flex-1">
                  <Popover
                    open={linkPickerOpen}
                    onOpenChange={setLinkPickerOpen}
                  >
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/role-has-required-aria-props -- shadcn combobox pattern: Radix Popover trigger keeps role="combobox"; Radix wires aria-controls to the popover content at runtime.
                        role="combobox"
                        aria-expanded={linkPickerOpen}
                        className="w-full justify-between font-normal"
                      >
                        <span className="truncate text-left">
                          {linkedContract?.name ??
                            "Select a contract to link..."}
                        </span>
                        <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      className="w-[var(--radix-popover-trigger-width)] p-0"
                      align="start"
                      sideOffset={4}
                    >
                      <Command shouldFilter={false}>
                        <CommandInput
                          placeholder="Search every contract..."
                          value={linkSearch}
                          onValueChange={setLinkSearch}
                        />
                        <CommandList className="!max-h-[50vh]">
                          <CommandEmpty>
                            {linkOptionsFetching
                              ? "Searching..."
                              : "No contract matches."}
                          </CommandEmpty>
                          <CommandGroup>
                            {linkOptions.map((c) => (
                              <CommandItem
                                key={c.id}
                                value={c.id}
                                onSelect={() => {
                                  setLinkedContract({ id: c.id, name: c.name })
                                  setLinkPickerOpen(false)
                                }}
                              >
                                <span className="truncate">{c.name}</span>
                                <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground">
                                  {c.vendor?.name}
                                </span>
                                {linkedContract?.id === c.id && (
                                  <Check className="ml-2 h-4 w-4 shrink-0" />
                                )}
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                      {linkCapNotice && (
                        <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                          {linkCapNotice}
                        </p>
                      )}
                    </PopoverContent>
                  </Popover>
                </div>
                {linkedContract && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => setLinkedContract(null)}
                    aria-label="Unlink contract"
                    title="Unlink contract"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </Field>

          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Financial Details</CardTitle>
          <CardDescription>Contract value and projections</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Contract Total"
              error={errors.totalValue?.message}
            >
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
                  $
                </span>
                <Input
                  type="number"
                  step="0.01"
                  {...register("totalValue", { valueAsNumber: true })}
                  className="pl-7"
                  placeholder="0"
                />
              </div>
              {cogAutoFilled && (
                <p className="text-xs text-muted-foreground mt-1">
                  Based on COG spend data
                </p>
              )}
              {listPriceHint && (
                <p
                  className="text-xs text-muted-foreground mt-1"
                  data-testid="list-price-sum-hint"
                >
                  {listPriceHint}
                </p>
              )}
            </Field>

            <Field label="Annual Value">
              <input
                type="hidden"
                {...register("annualValue", { valueAsNumber: true })}
              />
              <div className="flex h-10 items-center justify-between rounded-md border border-input bg-muted/30 px-3 text-sm">
                <span className="font-medium">
                  {annualValue
                    ? `$${Number(annualValue).toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                    : "—"}
                </span>
                <span className="text-xs text-muted-foreground">
                  computed
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Contract Total ÷ contract years
              </p>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <input type="hidden" {...register("complianceRate", {
              setValueAs: (v) => (v === "" || v == null ? null : Number(v)),
            })} />
            <input type="hidden" {...register("currentMarketShare", {
              setValueAs: (v) => (v === "" || v == null ? null : Number(v)),
            })} />
            <Field label="Compliance Rate (%)">
              <div className="flex h-10 items-center justify-between rounded-md border border-input bg-muted/30 px-3 text-sm">
                <span className="font-medium">
                  {metricsQuery.isFetching
                    ? "…"
                    : metricsQuery.data?.complianceRate != null
                      ? `${metricsQuery.data.complianceRate.toFixed(1)}%`
                      : "—"}
                </span>
                <span className="text-xs text-muted-foreground">computed</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {metricsQuery.data
                  ? describeComplianceScope(metricsQuery.data)
                  : "Calculated from COG + pricing files. Pick a vendor + categories."}
              </p>
            </Field>
            <Field label="Current Market Share (%)">
              <div className="flex h-10 items-center justify-between rounded-md border border-input bg-muted/30 px-3 text-sm">
                <span className="font-medium">
                  {metricsQuery.isFetching
                    ? "…"
                    : metricsQuery.data?.currentMarketShare != null
                      ? `${metricsQuery.data.currentMarketShare.toFixed(1)}%`
                      : "—"}
                </span>
                <span className="text-xs text-muted-foreground">computed</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {(metricsQuery.data &&
                  describeMarketShareScope(metricsQuery.data)) ||
                  "Vendor's category spend ÷ total facility spend in those categories."}
              </p>
            </Field>
            <Field
              label="Market Share Commitment (%)"
              error={errors.marketShareCommitment?.message}
            >
              <div className="relative">
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  {...register("marketShareCommitment", {
                    setValueAs: (v) =>
                      v === "" || v == null ? null : Number(v),
                  })}
                  className="pr-8"
                  placeholder="—"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground">
                  %
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Vendor&apos;s contractual target (manual — this is the goal,
                not the actual)
              </p>
            </Field>
          </div>

          <div className="mt-4 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium">
                  Per-category market-share commitments
                </p>
                <p className="text-xs text-muted-foreground">
                  Optional: override the contract-wide commitment for
                  specific categories. The market-share card overlays
                  these targets on the live actuals.
                </p>
              </div>
              <button
                type="button"
                className="text-xs font-medium text-primary hover:underline"
                onClick={addMsbcRow}
              >
                + Add category
              </button>
            </div>
            {msbcRows.length > 0 && (
              <div className="space-y-2">
                {msbcRows.map((row) => (
                  <div key={row._uid} className="flex items-end gap-2">
                    <div className="flex-1 space-y-1">
                      <label htmlFor={`msbc-category-${row._uid}`} className="text-xs text-muted-foreground">
                        Category
                      </label>
                      <Select
                        value={row.category}
                        onValueChange={(v) =>
                          updateMsbcRow(row._uid, { category: v })
                        }
                      >
                        <SelectTrigger id={`msbc-category-${row._uid}`}>
                          <SelectValue placeholder="Select category" />
                        </SelectTrigger>
                        <SelectContent>
                          {categories
                            .filter((c) =>
                              selectedCategoryIds.length === 0
                                ? true
                                : selectedCategoryIds.includes(c.id),
                            )
                            .map((c) => (
                              <SelectItem key={c.id} value={c.name}>
                                {c.name}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="w-32 space-y-1">
                      <label htmlFor={`msbc-commitment-${row._uid}`} className="text-xs text-muted-foreground">
                        Commitment %
                      </label>
                      <Input
                        id={`msbc-commitment-${row._uid}`}
                        type="number"
                        min="0"
                        max="100"
                        step="0.1"
                        value={row.commitmentPct}
                        onChange={(e) =>
                          updateMsbcRow(row._uid, {
                            commitmentPct: Number(e.target.value),
                          })
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className="mb-1.5 text-muted-foreground hover:text-destructive"
                      onClick={() => removeMsbcRow(row._uid)}
                      aria-label="Remove row"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
