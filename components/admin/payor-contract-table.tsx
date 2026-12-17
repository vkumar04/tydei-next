"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { keyedBy } from "@/lib/utils/keyed-list"
import { useDeferredValue, useMemo, useState } from "react"
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { toast } from "sonner"
import {
  Plus,
  FileText,
  CheckCircle,
  Check,
  ChevronDown,
  DollarSign,
  Building2,
  Eye,
  Edit,
  Trash2,
  Search,
  Download,
  Upload,
} from "lucide-react"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"
import { CptRateImportDialog } from "@/components/admin/cpt-rate-import-dialog"
import { PayorContractEditDialog } from "@/components/admin/payor-contract-edit-dialog"
import {
  getPayorContracts,
  getPayorContractStats,
  getPayorContractDetail,
  createPayorContract,
  deletePayorContract,
  adminDeletePayorContractRate,
  type AdminPayorContractRateRow,
  type AdminPayorContractRow,
} from "@/lib/actions/admin/payor-contracts"
import type { SafeResult } from "@/lib/actions/safe-result"
import { adminGetFacilityOptions } from "@/lib/actions/admin/facilities"
import { canonicalizePayorName } from "@/lib/case-costing/payor-name"
import { MultiProcedureRuleFields } from "@/components/shared/payor-contracts/multi-procedure-rule-fields"
import {
  EMPTY_MULTI_PROCEDURE_RULE_FORM,
  formatMultiProcedureRule,
  multiProcedureRuleCaption,
  multiProcedureRuleFromForm,
  type MultiProcedureRuleForm,
} from "@/lib/case-costing/multi-procedure-rule"
import { queryKeys } from "@/lib/query-keys"
import { formatCalendarDate, formatCurrency } from "@/lib/formatting"

const formatRate = (value: number) => formatCurrency(value, true)

export const PAYOR_CONTRACT_PAGE_SIZE = 20

export const COMMON_PAYOR_NAMES = [
  "Anthem Blue Cross Blue Shield",
  "United Healthcare",
  "Cigna",
  "Aetna",
  "Humana",
  "Blue Cross Blue Shield",
  "Medicare Advantage",
  "Medicaid Managed Care",
  "Workers Compensation",
] as const

export function payorNameOptions(
  rows: { payorName: string }[],
  common: readonly string[] = COMMON_PAYOR_NAMES,
): string[] {
  const byKey = new Map<string, string>()
  for (const source of [rows.map((r) => r.payorName), common]) {
    for (const raw of source) {
      const name = raw.trim()
      const key = canonicalizePayorName(name)
      if (!key) continue
      if (!byKey.has(key)) byKey.set(key, name)
    }
  }
  return Array.from(byKey.values()).sort((a, b) =>
    a.localeCompare(b, "en", { sensitivity: "base" }),
  )
}

export function filterPayorNames(options: string[], query: string): string[] {
  const q = query.trim().toLowerCase()
  if (!q) return options
  return options.filter((name) => name.toLowerCase().includes(q))
}

export function payorOptionsHeading(shown: number, total: number): string {
  const noun = `known payor${total === 1 ? "" : "s"}`
  return shown === total
    ? `${total} ${noun}`
    : `${shown} of ${total} ${noun}`
}

export function payorNameFreeTextOption(
  options: string[],
  query: string,
): string | null {
  const typed = query.trim()
  const key = canonicalizePayorName(typed)
  if (!key) return null
  return options.some((name) => canonicalizePayorName(name) === key)
    ? null
    : typed
}

export function payorContractPageInfo(
  total: number,
  page: number,
  shown: number,
  pageSize: number = PAYOR_CONTRACT_PAGE_SIZE,
): { pageCount: number; from: number; to: number } {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const start = (Math.max(1, page) - 1) * pageSize
  return {
    pageCount,
    from: shown === 0 ? 0 : start + 1,
    to: start + shown,
  }
}

function unwrapResult<T>(result: SafeResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

export function PayorContractTable() {
  const qc = useQueryClient()
  const [searchQuery, setSearchQuery] = useState("")
  const [page, setPage] = useState(1)
  const [showUploadDialog, setShowUploadDialog] = useState(false)
  const [payorPickerOpen, setPayorPickerOpen] = useState(false)
  const [payorSearch, setPayorSearch] = useState("")
  const [showRatesDialog, setShowRatesDialog] = useState(false)
  const [selectedContract, setSelectedContract] =
    useState<AdminPayorContractRow | null>(null)
  const [deleting, setDeleting] = useState<AdminPayorContractRow | null>(null)
  const [editing, setEditing] = useState<AdminPayorContractRow | null>(null)
  const [importing, setImporting] = useState<AdminPayorContractRow | null>(null)
  const [removingRate, setRemovingRate] = useState<AdminPayorContractRateRow | null>(null)

  const [newContract, setNewContract] = useState({
    payorName: "",
    payorType: "commercial" as
      | "commercial"
      | "medicare_advantage"
      | "medicaid_managed"
      | "workers_comp",
    facilityId: "",
    contractNumber: "",
    effectiveDate: "",
    expirationDate: "",
    notes: "",
  })
  const [newRule, setNewRule] = useState<MultiProcedureRuleForm>({
    ...EMPTY_MULTI_PROCEDURE_RULE_FORM,
  })

  const search = useDeferredValue(searchQuery.trim())

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.admin.payorContracts({ page, search }),
    queryFn: () =>
      getPayorContracts({
        page,
        pageSize: PAYOR_CONTRACT_PAGE_SIZE,
        search: search || undefined,
      }),
    placeholderData: keepPreviousData,
  })

  const { data: stats } = useQuery({
    queryKey: queryKeys.admin.payorContractStats(),
    queryFn: () => getPayorContractStats(),
  })

  const selectedId = selectedContract?.id ?? ""
  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: queryKeys.admin.payorContractDetail(selectedId),
    queryFn: () => getPayorContractDetail(selectedId),
    enabled: showRatesDialog && selectedId !== "",
  })

  const { data: facilityOptions } = useQuery({
    queryKey: queryKeys.admin.facilityOptions(),
    queryFn: () => adminGetFacilityOptions(),
    enabled: showUploadDialog,
  })

  const contracts = data?.contracts ?? []
  const total = data?.total ?? 0
  const facilities = facilityOptions ?? []

  const invalidatePayorContracts = () => {
    qc.invalidateQueries({ queryKey: queryKeys.admin.payorContracts() })
  }

  const resetForm = () => {
    setPayorSearch("")
    setNewContract({
      payorName: "",
      payorType: "commercial",
      facilityId: "",
      contractNumber: "",
      effectiveDate: "",
      expirationDate: "",
      notes: "",
    })
    setNewRule({ ...EMPTY_MULTI_PROCEDURE_RULE_FORM })
  }

  const createMut = useMutation({
    mutationFn: async (input: Parameters<typeof createPayorContract>[0]) =>
      unwrapResult(await createPayorContract(input)),
    onSuccess: () => {
      invalidatePayorContracts()
      setShowUploadDialog(false)
      resetForm()
      toast.success("Payor contract created")
    },
    onError: (err: Error) => {
      toast.error(`Could not create payor contract: ${clientErrorMessage(err, "unexpected error")}`)
    },
  })

  const deleteMut = useMutation({
    mutationFn: async (id: string) =>
      unwrapResult(await deletePayorContract(id)),
    onSuccess: () => {
      if (contracts.length === 1 && page > 1) setPage(page - 1)
      invalidatePayorContracts()
      setDeleting(null)
      toast.success("Payor contract deleted")
    },
    onError: (err: Error) => {
      toast.error(`Could not delete payor contract: ${clientErrorMessage(err, "unexpected error")}`)
    },
  })

  const removeRateMut = useMutation({
    mutationFn: async (input: { contractId: string; rateKey: string }) =>
      unwrapResult(await adminDeletePayorContractRate(input.contractId, input.rateKey)),
    onSuccess: (result) => {
      invalidatePayorContracts()
      setRemovingRate(null)
      toast.success(
        `Removed ${result.removed === 1 ? "the CPT rate" : `${result.removed} CPT rates`}; ${result.total} rate${result.total === 1 ? "" : "s"} remain.`,
      )
    },
    onError: (err: Error) => {
      toast.error(`Could not remove the CPT rate: ${clientErrorMessage(err, "unexpected error")}`)
    },
  })

  const handleSubmit = () => {
    if (!newContract.payorName || !newContract.facilityId) {
      toast.error("Payor name and facility are required")
      return
    }
    const rule = multiProcedureRuleFromForm(newRule)
    if (!rule.ok) {
      toast.error(rule.error)
      return
    }
    createMut.mutate({
      payorName: newContract.payorName,
      payorType: newContract.payorType,
      facilityId: newContract.facilityId,
      contractNumber: newContract.contractNumber || `AUTO-${Date.now()}`,
      effectiveDate:
        newContract.effectiveDate || new Date().toISOString().split("T")[0],
      expirationDate:
        newContract.expirationDate ||
        new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
          .toISOString()
          .split("T")[0],
      status: "active",
      cptRates: [],
      grouperRates: [],
      multiProcedureRule: rule.rule,
      implantPassthrough: true,
      implantMarkup: 0,
      notes: newContract.notes,
    })
  }

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "active":
        return (
          <Badge className="bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300">
            Active
          </Badge>
        )
      case "expired":
        return <Badge variant="destructive">Expired</Badge>
      case "pending":
        return <Badge variant="secondary">Pending</Badge>
      default:
        return <Badge variant="outline">{status}</Badge>
    }
  }

  const stat = (value: number | undefined) => value ?? "—"

  const payorNameRows = useMemo(
    () => (stats?.payorNames ?? []).map((payorName) => ({ payorName })),
    [stats],
  )
  const payorOptions = useMemo(
    () => payorNameOptions(payorNameRows),
    [payorNameRows],
  )
  const payorMatches = filterPayorNames(payorOptions, payorSearch)
  const payorFreeText = payorNameFreeTextOption(payorOptions, payorSearch)
  const choosePayor = (name: string) => {
    setNewContract((prev) => ({ ...prev, payorName: name }))
    setPayorSearch("")
    setPayorPickerOpen(false)
  }

  const pageInfo = payorContractPageInfo(total, page, contracts.length)
  const cptRates = detail?.cptRates ?? []
  const removingRateRowCount = removingRate
    ? cptRates.filter((r) => r.rateKey === removingRate.rateKey).length
    : 0
  const grouperRates = detail?.grouperRates ?? []

  return (
    <>
      <div className="flex items-center justify-end">
        <Dialog
          open={showUploadDialog}
          onOpenChange={(open) => {
            setShowUploadDialog(open)
            if (!open) resetForm()
          }}
        >
          <DialogTrigger asChild>
            <Button>
              <Plus className="mr-2 h-4 w-4" />
              Add Contract
            </Button>
          </DialogTrigger>
          <DialogContent className="w-full max-w-[calc(100vw-2rem)] sm:max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Add Payor Contract</DialogTitle>
              <DialogDescription>
                Enter the payor contract&apos;s details for case costing.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="payorName">Payor Name *</Label>
                  <Popover
                    open={payorPickerOpen}
                    onOpenChange={setPayorPickerOpen}
                  >
                    <PopoverTrigger asChild>
                      <Button
                        id="payorName"
                        type="button"
                        variant="outline"
                        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/role-has-required-aria-props -- shadcn combobox pattern: Radix Popover trigger keeps role="combobox"; Radix wires aria-controls to the popover content at runtime.
                        role="combobox"
                        aria-expanded={payorPickerOpen}
                        className="w-full justify-between font-normal"
                      >
                        <span className="truncate text-left">
                          {newContract.payorName || "Select or type a payor..."}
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
                          placeholder="Search payors, or type a new one..."
                          value={payorSearch}
                          onValueChange={setPayorSearch}
                        />
                        <CommandList>
                          <CommandEmpty>
                            Type a payor name to add it.
                          </CommandEmpty>
                          {payorMatches.length > 0 && (
                            <CommandGroup
                              heading={payorOptionsHeading(
                                payorMatches.length,
                                payorOptions.length,
                              )}
                            >
                              {payorMatches.map((name) => (
                                <CommandItem
                                  key={name}
                                  value={name}
                                  onSelect={() => choosePayor(name)}
                                >
                                  <span className="truncate">{name}</span>
                                  {newContract.payorName === name && (
                                    <Check className="ml-auto h-4 w-4 shrink-0" />
                                  )}
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          )}
                          {payorFreeText && (
                            <CommandGroup heading="Add a new payor">
                              <CommandItem
                                value={`new:${payorFreeText}`}
                                onSelect={() => choosePayor(payorFreeText)}
                              >
                                <Plus className="mr-2 h-4 w-4 shrink-0" />
                                <span className="truncate">
                                  Use &ldquo;{payorFreeText}&rdquo;
                                </span>
                              </CommandItem>
                            </CommandGroup>
                          )}
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="payorType">Contract Type</Label>
                  <Select
                    value={newContract.payorType}
                    onValueChange={(v) =>
                      setNewContract((prev) => ({
                        ...prev,
                        payorType: v as typeof prev.payorType,
                      }))
                    }
                  >
                    <SelectTrigger id="payorType">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="commercial">Commercial</SelectItem>
                      <SelectItem value="medicare_advantage">
                        Medicare Advantage
                      </SelectItem>
                      <SelectItem value="medicaid_managed">
                        Medicaid Managed
                      </SelectItem>
                      <SelectItem value="workers_comp">Workers Comp</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="facility">Facility *</Label>
                  <Select
                    value={newContract.facilityId}
                    onValueChange={(v) =>
                      setNewContract((prev) => ({ ...prev, facilityId: v }))
                    }
                  >
                    <SelectTrigger id="facility">
                      <SelectValue placeholder="Select facility..." />
                    </SelectTrigger>
                    <SelectContent>
                      {facilities.map((facility) => (
                        <SelectItem key={facility.id} value={facility.id}>
                          {facility.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="contractNumber">Contract Number</Label>
                  <Input
                    id="contractNumber"
                    value={newContract.contractNumber}
                    onChange={(e) =>
                      setNewContract((prev) => ({
                        ...prev,
                        contractNumber: e.target.value,
                      }))
                    }
                    placeholder="e.g., ASC-2024-001"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="effectiveDate">Effective Date</Label>
                  <Input
                    id="effectiveDate"
                    type="date"
                    value={newContract.effectiveDate}
                    onChange={(e) =>
                      setNewContract((prev) => ({
                        ...prev,
                        effectiveDate: e.target.value,
                      }))
                    }
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="expirationDate">Expiration Date</Label>
                  <Input
                    id="expirationDate"
                    type="date"
                    value={newContract.expirationDate}
                    onChange={(e) =>
                      setNewContract((prev) => ({
                        ...prev,
                        expirationDate: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>

              <MultiProcedureRuleFields
                idPrefix="new-multiProcedureRule"
                value={newRule}
                onChange={setNewRule}
              />

              <div className="space-y-2">
                <Label htmlFor="notes">Notes</Label>
                <Textarea
                  id="notes"
                  value={newContract.notes}
                  onChange={(e) =>
                    setNewContract((prev) => ({
                      ...prev,
                      notes: e.target.value,
                    }))
                  }
                  placeholder="Add any notes about this contract..."
                  rows={3}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setShowUploadDialog(false)}
              >
                Cancel
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={
                  !newContract.payorName ||
                  !newContract.facilityId ||
                  createMut.isPending
                }
              >
                {createMut.isPending ? "Saving..." : "Save Contract"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Total Contracts
            </CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stat(stats?.total)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Active Contracts
            </CardTitle>
            <CheckCircle className="h-4 w-4 text-green-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stat(stats?.active)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Total CPT Rates
            </CardTitle>
            <DollarSign className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {stat(stats?.cptRateCount)}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Payors Covered
            </CardTitle>
            <Building2 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {stat(stats?.payorCount)}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Contract List</CardTitle>
              <CardDescription>
                View and manage payor contracts and reimbursement rates
              </CardDescription>
            </div>
            <div className="relative w-64">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="Search payor contracts"
                placeholder="Search contracts..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setPage(1)
                }}
                className="pl-8"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Payor</TableHead>
                <TableHead>Facility</TableHead>
                <TableHead>Contract #</TableHead>
                <TableHead>Effective</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>CPT Rates</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="text-center py-8 text-muted-foreground"
                  >
                    Loading contracts...
                  </TableCell>
                </TableRow>
              )}
              {!isLoading &&
                contracts.map((contract) => (
                  <TableRow key={contract.id}>
                    <TableCell className="font-medium">
                      {contract.payorName}
                    </TableCell>
                    <TableCell>{contract.facilityName}</TableCell>
                    <TableCell className="tabular-nums text-sm">
                      {contract.contractNumber}
                    </TableCell>
                    <TableCell>{formatCalendarDate(contract.effectiveDate)}</TableCell>
                    <TableCell>{formatCalendarDate(contract.expirationDate)}</TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {contract.cptRateCount} rates
                      </Badge>
                    </TableCell>
                    <TableCell>{getStatusBadge(contract.status)}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`View rates for ${contract.payorName}`}
                          onClick={() => {
                            setSelectedContract(contract)
                            setShowRatesDialog(true)
                          }}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Import rates for ${contract.payorName}`}
                          onClick={() => setImporting(contract)}
                        >
                          <Upload className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Edit ${contract.payorName}`}
                          onClick={() => setEditing(contract)}
                        >
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Delete ${contract.payorName}`}
                          onClick={() => setDeleting(contract)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              {!isLoading && contracts.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="text-center py-8 text-muted-foreground"
                  >
                    No contracts found. Add your first payor contract to get
                    started.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>

          {!isLoading && contracts.length > 0 && (
            <div className="mt-4 flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                Showing {pageInfo.from}–{pageInfo.to} of {total}
                {search ? " matching" : ""} contract
                {total === 1 ? "" : "s"}
                {pageInfo.pageCount > 1
                  ? ` · page ${page} of ${pageInfo.pageCount}`
                  : ""}
              </p>
              {pageInfo.pageCount > 1 && (
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPage(Math.max(1, page - 1))}
                    disabled={page <= 1}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setPage(Math.min(pageInfo.pageCount, page + 1))
                    }
                    disabled={page >= pageInfo.pageCount}
                  >
                    Next
                  </Button>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={showRatesDialog} onOpenChange={setShowRatesDialog}>
        <DialogContent className="w-full max-w-[calc(100vw-2rem)] sm:max-w-4xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {selectedContract?.payorName} - Contract Rates
            </DialogTitle>
            <DialogDescription>
              CPT code reimbursement rates for {selectedContract?.facilityName}
            </DialogDescription>
          </DialogHeader>

          {selectedContract && (
            <Tabs defaultValue="cpt-rates" className="w-full">
              <TabsList>
                <TabsTrigger value="cpt-rates">
                  CPT Rates ({detail ? cptRates.length : selectedContract.cptRateCount})
                </TabsTrigger>
                <TabsTrigger value="groupers">
                  Groupers ({selectedContract.grouperRateCount})
                </TabsTrigger>
                <TabsTrigger value="terms">Contract Terms</TabsTrigger>
              </TabsList>

              <TabsContent value="cpt-rates" className="mt-4">
                <div className="rounded-md border max-h-96 overflow-y-auto">
                  <Table>
                    <TableHeader className="sticky top-0 bg-background">
                      <TableRow>
                        <TableHead>CPT Code</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead className="text-right">Rate</TableHead>
                        <TableHead>Effective</TableHead>
                        <TableHead className="w-12">
                          <span className="sr-only">Actions</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {detailLoading && (
                        <TableRow>
                          <TableCell
                            colSpan={5}
                            className="text-center py-6 text-muted-foreground"
                          >
                            Loading rates...
                          </TableCell>
                        </TableRow>
                      )}
                      {!detailLoading && cptRates.length === 0 && (
                        <TableRow>
                          <TableCell
                            colSpan={5}
                            className="text-center py-6 text-muted-foreground"
                          >
                            No CPT rates configured yet.
                          </TableCell>
                        </TableRow>
                      )}
                      {keyedBy(cptRates, (r) => r.rateKey).map(({ key, item: rate }) => (
                        <TableRow key={key}>
                          <TableCell className="tabular-nums font-medium">
                            {rate.cptCode}
                          </TableCell>
                          <TableCell>{rate.description}</TableCell>
                          <TableCell className="text-right font-medium text-green-600 dark:text-green-400">
                            {rate.rate === null ? "—" : formatRate(rate.rate)}
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {rate.effectiveDate
                              ? formatCalendarDate(rate.effectiveDate)
                              : "—"}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Remove CPT rate ${rate.cptCode || "(no code)"}${rate.effectiveDate ? ` effective ${formatCalendarDate(rate.effectiveDate)}` : ""}`}
                              disabled={removeRateMut.isPending}
                              onClick={() => setRemovingRate(rate)}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </TabsContent>

              <TabsContent value="groupers" className="mt-4">
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Grouper</TableHead>
                        <TableHead className="text-right">Rate</TableHead>
                        <TableHead>CPT Codes</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {!detailLoading && grouperRates.length === 0 && (
                        <TableRow>
                          <TableCell
                            colSpan={3}
                            className="text-center py-6 text-muted-foreground"
                          >
                            No grouper rates configured yet.
                          </TableCell>
                        </TableRow>
                      )}
                      {keyedBy(grouperRates, (g) => g.grouperName).map(
                        ({ key, item: grouper }) => (
                          <TableRow key={key}>
                            <TableCell className="font-medium">
                              {grouper.grouperName}
                            </TableCell>
                            <TableCell className="text-right font-medium text-green-600 dark:text-green-400">
                              {formatRate(grouper.rate)}
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground">
                              {grouper.cptCodes?.length
                                ? grouper.cptCodes.join(", ")
                                : "—"}
                            </TableCell>
                          </TableRow>
                        )
                      )}
                    </TableBody>
                  </Table>
                </div>
              </TabsContent>

              <TabsContent value="terms" className="mt-4">
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm">
                          Multiple Procedure Rule
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <p className="text-2xl font-bold">
                          {detail
                            ? formatMultiProcedureRule(detail.multiProcedureRule)
                            : "—"}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {multiProcedureRuleCaption(detail?.multiProcedureRule)}
                        </p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm">
                          Implant Passthrough
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <p className="text-2xl font-bold">
                          {detail ? (detail.implantPassthrough ? "Yes" : "No") : "—"}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {detail?.implantMarkup ?? 0}% markup on
                          invoice cost
                        </p>
                      </CardContent>
                    </Card>
                  </div>
                  {detail?.notes && (
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm">Notes</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <p className="text-sm">{detail.notes}</p>
                      </CardContent>
                    </Card>
                  )}
                </div>
              </TabsContent>
            </Tabs>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowRatesDialog(false)}
            >
              Close
            </Button>
            <Button>
              <Download className="mr-2 h-4 w-4" />
              Export Rates
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {editing && (
        <PayorContractEditDialog
          key={editing.id}
          contract={editing}
          onClose={() => setEditing(null)}
        />
      )}

      <CptRateImportDialog
        contract={importing}
        onOpenChange={(open) => {
          if (!open) setImporting(null)
        }}
      />

      <ConfirmDialog
        open={!!removingRate}
        onOpenChange={(open) => {
          if (!open) setRemovingRate(null)
        }}
        title="Remove CPT rate"
        description={
          removingRate
            ? `Remove the ${removingRate.rate === null ? "unreadable" : formatRate(removingRate.rate)} rate for CPT ${removingRate.cptCode || "(no code)"}${removingRate.effectiveDate ? ` effective ${formatCalendarDate(removingRate.effectiveDate)}` : " (no effective date)"} from ${selectedContract?.payorName ?? "this contract"}?${removingRateRowCount > 1 ? ` ${removingRateRowCount} stored rates share this CPT code and effective date; all ${removingRateRowCount} will be removed.` : ""} Cases priced from this rate will be repriced from the contract's other rates.`
            : ""
        }
        onConfirm={async () => {
          if (removingRate && selectedContract) {
            await removeRateMut
              .mutateAsync({ contractId: selectedContract.id, rateKey: removingRate.rateKey })
              .catch(() => undefined)
          }
        }}
        isLoading={removeRateMut.isPending}
        variant="destructive"
      />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={() => setDeleting(null)}
        title="Delete Payor Contract"
        description={`Delete payor contract "${deleting?.payorName}"?`}
        onConfirm={async () => {
          if (deleting) {
            await deleteMut.mutateAsync(deleting.id).catch(() => undefined)
          }
        }}
        isLoading={deleteMut.isPending}
        variant="destructive"
      />
    </>
  )
}
