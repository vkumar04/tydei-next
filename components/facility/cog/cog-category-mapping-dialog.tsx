"use client"

/**
 * Category Mapping dialog — the category twin of the Vendor Mapping
 * dialog (#4, Vick 2026-05-31). Lets the user map COG category variants
 * ("JOINT", "CONSTRUCTS-JOINT-Hip") to one canonical category
 * ("Ortho-Joints"), the same way vendor names are mapped. Retags existing
 * rows + persists a confirmed rule the import resolver applies going
 * forward.
 */
import { useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Check, ChevronDown, Loader2, X } from "lucide-react"
import { toast } from "sonner"
import { warnRecomputeFailures } from "@/hooks/recompute-failures-toast"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  getCOGCategoryMappings,
  remapCOGCategory,
  type CogCategoryMapping,
} from "@/lib/actions/cog-category-mapping"
import { getCategories } from "@/lib/actions/categories"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { queryKeys } from "@/lib/query-keys"
import { COG_INVALIDATE } from "@/hooks/use-cog"
import { cn } from "@/lib/utils"
import { formatCurrency } from "@/lib/formatting"

// Sentinel for the "Keep as-is" target — maps the source category to
// itself so it counts as a confirmed/recognized mapping rather than
// showing "Unmapped" (mirrors the pricing remap dialog's KEEP_AS_IS).
const KEEP_AS_IS = "__keep__"

interface Props {
  facilityId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function CogCategoryMappingDialog({
  facilityId,
  open,
  onOpenChange,
}: Props) {
  const [filter, setFilter] = useState("")

  const mappingsQuery = useQuery({
    queryKey: queryKeys.cogRecords.categoryMappings(facilityId),
    queryFn: getCOGCategoryMappings,
    enabled: open,
  })
  const categoriesQuery = useQuery({
    queryKey: queryKeys.categories.all,
    queryFn: () => getCategories(),
    enabled: open,
  })

  const filtered = useMemo(() => {
    const rows = mappingsQuery.data ?? []
    const q = filter.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(
      (r) =>
        r.category.toLowerCase().includes(q) ||
        (r.mappedTo ?? "").toLowerCase().includes(q),
    )
  }, [mappingsQuery.data, filter])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Category Mapping</DialogTitle>
          <DialogDescription>
            Map COG category names to one canonical category — the same way
            vendor names are mapped. Combine variants ("JOINT" /
            "CONSTRUCTS-JOINT-Hip" → "Ortho-Joints") so COG and price-file
            categories line up. Changes retag existing rows and apply to
            future imports automatically.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search categories…"
            className="max-w-sm"
          />
          <div className="text-muted-foreground text-xs">
            {mappingsQuery.data
              ? `${mappingsQuery.data.length} distinct categories`
              : ""}
          </div>
        </div>

        <div className="max-h-[60vh] overflow-auto rounded-md border">
          <Table>
            <TableHeader className="bg-muted/50 sticky top-0">
              <TableRow>
                <TableHead>COG category</TableHead>
                <TableHead className="text-right">Records</TableHead>
                <TableHead className="text-right">Spend</TableHead>
                <TableHead>Mapped to</TableHead>
                <TableHead className="w-[120px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {mappingsQuery.isLoading ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center">
                    <Loader2 className="mx-auto h-4 w-4 animate-spin" />
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="text-muted-foreground py-8 text-center"
                  >
                    No COG categories yet.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((row) => (
                  <MappingRow
                    key={row.category}
                    row={row}
                    categories={(categoriesQuery.data ?? []).map((c) => c.name)}
                  />
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function MappingRow({
  row,
  categories,
}: {
  row: CogCategoryMapping
  categories: string[]
}) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<string | null>(row.mappedTo)
  const [syncedMappedTo, setSyncedMappedTo] = useState(row.mappedTo)
  if (syncedMappedTo !== row.mappedTo) {
    setSyncedMappedTo(row.mappedTo)
    setPending(row.mappedTo)
  }

  const dirty = pending !== row.mappedTo

  const mutation = useMutation({
    mutationFn: remapCOGCategory,
    onSuccess: (res) => {
      toast.success(
        `Re-mapped ${res.recordsUpdated} record${res.recordsUpdated === 1 ? "" : "s"}`,
      )
      warnRecomputeFailures("Category remap", res)
      for (const key of COG_INVALIDATE) {
        queryClient.invalidateQueries({ queryKey: key })
      }
      // Kept broad: a category remap retro-rewrites scoped spend across
      // every contract carrying that category — the affected contract ids
      // aren't known here, so refresh the whole contracts family.
      queryClient.invalidateQueries({ queryKey: queryKeys.contracts.all })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Re-map failed")
    },
  })

  // Targets: the canonical category list, minus this row's own name (the
  // own-name case is offered as the dedicated "Keep as-is" option below so
  // it reads as confirming the current name rather than a remap).
  const options = useMemo(
    () => categories.filter((c) => c.toLowerCase() !== row.category.toLowerCase()),
    [categories, row.category],
  )

  // "Keep as-is" is selected when the pending target equals this row's own
  // category name (a self-mapping). Persisting it writes a confirmed
  // CategoryMapping where contractCategory === cogCategory, so the resolver
  // treats the category as recognized instead of leaving it "Unmapped".
  const isKeepAsIs =
    pending !== null && pending.toLowerCase() === row.category.toLowerCase()

  // Charles 2026-06-09 ("Says unmapped here instead of Keep as is"):
  // a category that IS a canonical ProductCategory name (typically the
  // TARGET of his other mappings — "Ortho-Joints", "Spine", …) has no
  // mapping rule of its own, but it isn't "Unmapped" — the resolver
  // recognizes exact canonical names as-is. Labeling these "Unmapped"
  // reads like every row still needs fixing. Display-only: no rule is
  // written until the user explicitly picks "Keep as-is" + Apply.
  const isCanonicalAsIs =
    pending === null &&
    categories.some(
      (c) =>
        canonicalizeCategoryName(c) === canonicalizeCategoryName(row.category),
    )

  return (
    <TableRow>
      <TableCell className="font-medium">{row.category}</TableCell>
      <TableCell className="text-right tabular-nums">
        {row.recordCount.toLocaleString()}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {formatCurrency(row.totalSpend)}
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-1">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- shadcn/Radix combobox pattern: the trigger is a Button in a Popover, not a native input/select.
                role="combobox"
                aria-expanded={open}
                aria-controls="cog-category-mapping-listbox"
                className="w-[240px] justify-between"
              >
                <span className="truncate">
                  {isKeepAsIs ? (
                    `Keep as-is (${row.category})`
                  ) : isCanonicalAsIs ? (
                    "Keep as-is"
                  ) : (
                    pending ?? (
                      <span className="text-muted-foreground italic">
                        Unmapped
                      </span>
                    )
                  )}
                </span>
                <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              id="cog-category-mapping-listbox"
              className="w-[300px] p-0"
              align="start"
              style={{
                maxHeight:
                  "var(--radix-popover-content-available-height, 60vh)",
              }}
            >
              <Command>
                <CommandInput placeholder="Search categories…" />
                <CommandList style={{ maxHeight: 320 }}>
                  <CommandEmpty>No categories found.</CommandEmpty>
                  <CommandGroup>
                    <CommandItem
                      value={`${KEEP_AS_IS} ${row.category}`}
                      onSelect={() => {
                        // Self-map: confirm this category's own name.
                        setPending(row.category)
                        setOpen(false)
                      }}
                    >
                      <Check
                        className={cn(
                          "mr-2 h-4 w-4",
                          isKeepAsIs ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <span className="flex-1 truncate">
                        Keep as-is{" "}
                        <span className="text-muted-foreground">
                          ({row.category})
                        </span>
                      </span>
                    </CommandItem>
                  </CommandGroup>
                  <CommandGroup heading={`${options.length} categories`}>
                    {options.map((c) => (
                      <CommandItem
                        key={c}
                        value={c}
                        onSelect={() => {
                          setPending(c)
                          setOpen(false)
                        }}
                      >
                        <Check
                          className={cn(
                            "mr-2 h-4 w-4",
                            pending === c ? "opacity-100" : "opacity-0",
                          )}
                        />
                        <span className="flex-1 truncate">{c}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
          {row.mappedToIsGlobal && pending === row.mappedTo && (
            <Badge
              variant="outline"
              className="shrink-0"
              title="Set by an administrator for every facility. Pick another category or Keep as-is to override it here."
            >
              Global default
            </Badge>
          )}
          {pending !== null && !(row.mappedToIsGlobal && pending === row.mappedTo) && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
              title="Unmap"
              onClick={() => setPending(null)}
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
        {/* Bug 1/10 follow-up: pre-proposed canonical target for unmapped
            rows. One click fills it in; the user still presses Apply. */}
        {pending === null && row.suggestedTarget && (
          <button
            type="button"
            className="mt-1 text-xs text-primary hover:underline"
            onClick={() => setPending(row.suggestedTarget)}
          >
            Suggested: {row.suggestedTarget} — click to use
          </button>
        )}
      </TableCell>
      <TableCell>
        <Button
          size="sm"
          variant={dirty ? "default" : "ghost"}
          disabled={!dirty || mutation.isPending}
          onClick={() =>
            mutation.mutate({
              cogCategory: row.category,
              contractCategory: pending,
            })
          }
        >
          {mutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            "Apply"
          )}
        </Button>
      </TableCell>
    </TableRow>
  )
}
