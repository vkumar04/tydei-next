"use client"

// read-only-guard-skip: opened only from the CogControlBar Category Mapping button and the contract Pricing tab Map Categories button, both inside ReadOnlyGuard

import { clientErrorMessage } from "@/lib/action-result"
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
      queryClient.invalidateQueries({ queryKey: queryKeys.contracts.all })
    },
    onError: (err) => {
      toast.error(clientErrorMessage(err, "Re-map failed"))
    },
  })

  const options = useMemo(
    () => categories.filter((c) => c.toLowerCase() !== row.category.toLowerCase()),
    [categories, row.category],
  )

  const isKeepAsIs =
    pending !== null && pending.toLowerCase() === row.category.toLowerCase()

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
