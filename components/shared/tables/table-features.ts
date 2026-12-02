import {
  tableFeatures,
  rowSortingFeature,
  columnFilteringFeature,
  columnFacetingFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  columnVisibilityFeature,
  columnSizingFeature,
  createSortedRowModel,
  createFilteredRowModel,
  createPaginatedRowModel,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFacetedMinMaxValues,
  sortFns,
  filterFn_includesString,
  filterFn_arrIncludesSome,
  filterFn_inNumberRange,
  type RowData,
  type ColumnDef as TanStackColumnDef,
  type Column as TanStackColumn,
  type CellContext as TanStackCellContext,
} from "@tanstack/react-table"

export interface AppColumnMeta {
  filterVariant?: "text" | "select" | "range" | "none"
  filterLabel?: string
}

function selectAnyOfImpl(
  row: { getValue: (columnId: string) => unknown },
  columnId: string,
  filterValue: unknown,
): boolean {
  const selected = Array.isArray(filterValue) ? filterValue.map(String) : []
  const value = row.getValue(columnId)
  if (Array.isArray(value)) {
    return value.some((v) => selected.includes(String(v)))
  }
  return value != null && selected.includes(String(value))
}
selectAnyOfImpl.autoRemove = (value: unknown) =>
  !Array.isArray(value) || value.length === 0

export const filterFn_selectAnyOf = selectAnyOfImpl

export function filterFnForVariant(
  variant: AppColumnMeta["filterVariant"],
): "selectAnyOf" | "inNumberRange" | "includesString" {
  if (variant === "select") return "selectAnyOf"
  if (variant === "range") return "inNumberRange"
  return "includesString"
}

export const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  columnFilteringFeature,
  columnFacetingFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  columnVisibilityFeature,
  columnSizingFeature,
  sortedRowModel: createSortedRowModel(),
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  facetedMinMaxValues: createFacetedMinMaxValues(),
  sortFns,
  filterFns: {
    includesString: filterFn_includesString,
    arrIncludesSome: filterFn_arrIncludesSome,
    inNumberRange: filterFn_inNumberRange,
    selectAnyOf: filterFn_selectAnyOf,
  },
  columnMeta: {} as AppColumnMeta,
})

export type DataTableFeatures = typeof dataTableFeatures

export type ColumnDef<TData extends RowData, TValue = unknown> = TanStackColumnDef<
  DataTableFeatures,
  TData,
  TValue
>

export type TableColumn<TData extends RowData, TValue = unknown> = TanStackColumn<
  DataTableFeatures,
  TData,
  TValue
>

export type TableCellContext<TData extends RowData, TValue = unknown> = TanStackCellContext<
  DataTableFeatures,
  TData,
  TValue
>

export function sortingEnabledFor(rowCount: number): boolean {
  return rowCount > 0
}
