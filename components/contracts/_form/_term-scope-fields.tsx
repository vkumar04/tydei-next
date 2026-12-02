"use client"

import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Field } from "@/components/shared/forms/field"
import type { TermFormValues } from "@/lib/validators/contract-terms"
import {
  SpecificItemsPicker,
  type VendorItem,
} from "../specific-items-picker"
import { isCarveOutScopeLocked } from "@/lib/contracts/carve-out-scope"
import { CptCodeList } from "./_cpt-code-list"
import { ReferenceNumberList } from "./_reference-number-list"
import { CategoryMappingSuggestions } from "./_category-mapping-suggestions"

interface TermVolumeTypeFieldProps {
  term: TermFormValues
  onUpdate: (updated: Partial<TermFormValues>) => void
}

export function TermVolumeTypeField({ term, onUpdate }: TermVolumeTypeFieldProps) {
  return (
    <Field label="Volume Counted By">
      <Select
        value={term.volumeType ?? "procedure_code"}
        onValueChange={(v) => {
          const next = v as TermFormValues["volumeType"]
          if (next === "all_products") {
            onUpdate({
              volumeType: next,
              appliesTo: "all_products",
              cptCodes: [],
              scopedCategoryId: undefined,
              scopedCategoryIds: undefined,
            })
          } else if (next === "product_category") {
            onUpdate({
              volumeType: next,
              appliesTo: "specific_category",
            })
          } else {
            onUpdate({ volumeType: next })
          }
        }}
      >
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all_products">
            All products on contract (count units)
          </SelectItem>
          <SelectItem value="procedure_code">
            Procedure code (CPT)
          </SelectItem>
          <SelectItem value="product_category">
            Product category (units)
          </SelectItem>
          <SelectItem value="catalog_cap_based">
            Catalog / cap based
          </SelectItem>
          <SelectItem value="purchase_order">
            Purchase order (count POs)
          </SelectItem>
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        How units are tallied — product units, CPT procedures,
        or PO count. Product Scope below picks which products
        count toward it.
      </p>
    </Field>
  )
}

interface TermScopeFieldsProps {
  term: TermFormValues
  onUpdate: (updated: Partial<TermFormValues>) => void
  resolvedCategories: { id: string; name: string }[]
  availableItems: VendorItem[]
}

export function TermScopeFields({
  term,
  onUpdate,
  resolvedCategories,
  availableItems,
}: TermScopeFieldsProps) {
  return (
    <>
      {isCarveOutScopeLocked(term.termType) ? (
        <Field label="Product Scope">
          <Select value="auto" disabled>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">
                Auto (from pricing file)
              </SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Scope and per-SKU rebate % come from the Pricing tab.
            Upload a pricing file with a carve-out % column to
            populate items.
          </p>
          <div className="mt-2">
            <SpecificItemsPicker
              availableItems={availableItems}
              selected={term.scopedItemNumbers ?? []}
              onChange={() => {}}
              readOnly
            />
          </div>
        </Field>
      ) : (
        <Field label="Product Scope">
          <Select
            value={
              term.termType === "volume_rebate" &&
              term.volumeType === "product_category"
                ? "specific_category"
                : term.appliesTo
            }
            disabled={
              term.termType === "volume_rebate" &&
              term.volumeType === "all_products" &&
              term.appliesTo === "all_products"
            }
            onValueChange={(v) =>
              onUpdate({
                appliesTo: v,
                scopedCategoryId:
                  v === "specific_category"
                    ? term.scopedCategoryId
                    : undefined,
                scopedCategoryIds:
                  v === "specific_category"
                    ? term.scopedCategoryIds
                    : undefined,
              })
            }
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {!(
                term.termType === "volume_rebate" &&
                term.volumeType === "product_category"
              ) && (
                <SelectItem value="all_products">All Products</SelectItem>
              )}
              <SelectItem value="specific_category">Specific Category</SelectItem>
              <SelectItem value="specific_items">Specific Items</SelectItem>
            </SelectContent>
          </Select>
          {term.termType === "volume_rebate" &&
            term.volumeType === "all_products" &&
            term.appliesTo === "all_products" && (
              <p className="text-xs text-muted-foreground">
                Locked to All Products by &quot;All products on
                contract&quot; above.
              </p>
            )}
          {term.termType === "volume_rebate" &&
            term.volumeType === "product_category" && (
              <p className="text-xs text-muted-foreground">
                &quot;Product category (units)&quot; counts volume by
                category — pick at least one category below. All
                Products isn&apos;t available for this volume type.
              </p>
            )}
        </Field>
      )}

      {term.appliesTo === "specific_category" && (
        <Field label="Categories" required>
          <CategoryMappingSuggestions
            scopedCategoryIds={term.scopedCategoryIds ?? []}
            resolvedCategories={resolvedCategories}
          />
          {resolvedCategories.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Loading categories…
            </p>
          ) : (
            <div className="space-y-2">
              <Select
                value=""
                onValueChange={(categoryId) => {
                  if (!categoryId) return
                  const cur = term.scopedCategoryIds ?? []
                  if (cur.includes(categoryId)) return
                  const next = [...cur, categoryId]
                  onUpdate({
                    scopedCategoryIds: next,
                    scopedCategoryId: next[0],
                  })
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Pick a category" />
                </SelectTrigger>
                <SelectContent>
                  {resolvedCategories.map((c) => {
                    const selectedIds = term.scopedCategoryIds ?? []
                    const alreadyPicked = selectedIds.includes(c.id)
                    return (
                      <SelectItem
                        key={c.id}
                        value={c.id}
                        disabled={alreadyPicked}
                      >
                        {c.name}
                        {alreadyPicked ? " (added)" : ""}
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
              {(term.scopedCategoryIds ?? []).length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {(term.scopedCategoryIds ?? []).map((id) => {
                    const c = resolvedCategories.find(
                      (r) => r.id === id,
                    )
                    if (!c) return null
                    return (
                      <Badge
                        key={id}
                        variant="secondary"
                        className="pr-1"
                      >
                        <span className="text-xs">{c.name}</span>
                        <button
                          type="button"
                          className="ml-1 rounded hover:bg-accent px-1"
                          aria-label={`Remove ${c.name}`}
                          onClick={() => {
                            const next = (
                              term.scopedCategoryIds ?? []
                            ).filter((x) => x !== id)
                            onUpdate({
                              scopedCategoryIds: next,
                              scopedCategoryId: next[0],
                            })
                          }}
                        >
                          ×
                        </button>
                      </Badge>
                    )
                  })}
                </div>
              ) : null}
            </div>
          )}
        </Field>
      )}

      {!isCarveOutScopeLocked(term.termType) &&
        term.appliesTo === "specific_items" && (
          <Field label="Items">
            <SpecificItemsPicker
              availableItems={availableItems}
              selected={term.scopedItemNumbers ?? []}
              onChange={(next) =>
                onUpdate({ scopedItemNumbers: next })
              }
            />
          </Field>
        )}

      {((term.tiers ?? []).some(
        (t) => t.rebateType === "per_procedure_rebate",
      ) ||
        (term.termType === "volume_rebate" &&
          term.volumeType === "procedure_code") ||
        term.termType === "capitated_pricing_rebate" ||
        term.termType === "rebate_per_use") && (
        <Field label="CPT Codes">
          <CptCodeList
            values={term.cptCodes ?? []}
            onChange={(next) =>
              onUpdate({ cptCodes: next })
            }
          />
        </Field>
      )}

      <Field label="Reference Numbers">
        <ReferenceNumberList
          values={term.referenceNumbers ?? []}
          onChange={(next) =>
            onUpdate({ referenceNumbers: next })
          }
        />
      </Field>
    </>
  )
}
