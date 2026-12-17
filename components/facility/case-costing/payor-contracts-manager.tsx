"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { keyedBy } from "@/lib/utils/keyed-list"
import { useState, useCallback } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import { useCanMutate } from "@/components/shared/auth/access-context"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Progress } from "@/components/ui/progress"
import {
  Upload,
  FileText,
  DollarSign,
  Trash2,
  Eye,
  Plus,
  ScanText,
  Loader2,
  CheckCircle2,
  Building2,
  Calendar,
  Pencil,
} from "lucide-react"
import { toast } from "sonner"
import { usePayorContracts } from "@/hooks/use-case-costing"
import {
  useCreatePayorContract,
  useDeletePayorContract,
  useImportPayorRates,
  useUpdatePayorContract,
} from "@/hooks/use-payor-contracts-manager"
import type {
  CreatePayorContractInput,
  UpdatePayorContractInput,
} from "@/lib/validators/payor-contracts"
import type { FacilityPayorContract } from "@/lib/actions/payor-contracts"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"
import { MultiProcedureRuleFields } from "@/components/shared/payor-contracts/multi-procedure-rule-fields"
import {
  EMPTY_MULTI_PROCEDURE_RULE_FORM,
  formatMultiProcedureRule,
  multiProcedureRuleCaption,
  multiProcedureRuleFromForm,
  multiProcedureRuleToForm,
  multiProcedureRuleFromExtraction,
  sameMultiProcedureRule,
  type MultiProcedureRule,
  type MultiProcedureRuleForm,
} from "@/lib/case-costing/multi-procedure-rule"

interface PayorContractsManagerProps {
  facilityId: string
}

export function parseCPTRatesFromText(
  text: string,
): { cptCode: string; description: string; rate: number }[] {
  const rates: { cptCode: string; description: string; rate: number }[] = []
  const lines = text.split("\n").filter((l) => l.trim())
  for (const line of lines) {
    const match = line.match(/(\d{5})\s*[,|\t]\s*(.+?)\s*[,|\t]\s*\$?([\d,]+\.?\d*)/)
    if (match) {
      rates.push({
        cptCode: match[1],
        description: match[2].trim(),
        rate: parseFloat(match[3].replace(/,/g, "")),
      })
      continue
    }
    const simple = line.match(/(\d{5})\s+\$?([\d,]+\.?\d*)/)
    if (simple) {
      rates.push({
        cptCode: simple[1],
        description: "",
        rate: parseFloat(simple[2].replace(/,/g, "")),
      })
    }
  }
  return rates
}

export function PayorContractsManager({ facilityId }: PayorContractsManagerProps) {
  const { data: contracts, isLoading } = usePayorContracts()
  const createMutation = useCreatePayorContract()
  const deleteMutation = useDeletePayorContract()
  const importRatesMutation = useImportPayorRates()
  const updateMutation = useUpdatePayorContract()
  const canMutate = useCanMutate()
  const [pendingDelete, setPendingDelete] = useState<{
    id: string
    payorName: string
  } | null>(null)

  const [showUploadDialog, setShowUploadDialog] = useState(false)
  const [uploadTab, setUploadTab] = useState<"new" | "add-rates">("new")
  const [showPreviewDialog, setShowPreviewDialog] = useState(false)
  const [previewContractId, setPreviewContractId] = useState<string | null>(null)
  const [editTermContractId, setEditTermContractId] = useState<string | null>(null)

  const [payorName, setPayorName] = useState("")
  const [contractNumber, setContractNumber] = useState("")
  const [payorType, setPayorType] = useState<"commercial" | "medicare_advantage" | "medicaid_managed" | "workers_comp">("commercial")
  const [effectiveDate, setEffectiveDate] = useState("")
  const [expirationDate, setExpirationDate] = useState("")
  const [notes, setNotes] = useState("")
  const [ruleForm, setRuleForm] = useState<MultiProcedureRuleForm>({
    ...EMPTY_MULTI_PROCEDURE_RULE_FORM,
  })

  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [isExtracting, setIsExtracting] = useState(false)
  const [extractionProgress, setExtractionProgress] = useState(0)
  const [extractedRates, setExtractedRates] = useState<{ cptCode: string; description?: string; rate: number; effectiveDate?: string }[]>([])
  const [extractedGroupers, setExtractedGroupers] = useState<{ grouperName: string; rate: number; cptCodes: string[] }[]>([])
  const [extractionDone, setExtractionDone] = useState(false)
  const [archivedS3Key, setArchivedS3Key] = useState<string | null>(null)

  const [rateText, setRateText] = useState("")

  const [selectedContractId, setSelectedContractId] = useState("")

  const previewContract = contracts?.find((c) => c.id === previewContractId)
  const editTermContract = contracts?.find((c) => c.id === editTermContractId)

  const resetForm = useCallback(() => {
    setPayorName("")
    setContractNumber("")
    setPayorType("commercial")
    setEffectiveDate("")
    setExpirationDate("")
    setNotes("")
    setRuleForm({ ...EMPTY_MULTI_PROCEDURE_RULE_FORM })
    setSelectedFile(null)
    setIsExtracting(false)
    setExtractionProgress(0)
    setExtractedRates([])
    setExtractedGroupers([])
    setExtractionDone(false)
    setArchivedS3Key(null)
    setRateText("")
    setSelectedContractId("")
  }, [])

  const [extractionStep, setExtractionStep] = useState("")

  async function handleExtract() {
    if (!selectedFile) return
    setIsExtracting(true)
    setExtractionProgress(5)
    setExtractionStep("Uploading document...")

    try {
      const formData = new FormData()
      formData.append("file", selectedFile)

      setExtractionStep("Reading contract PDF...")
      const interval = setInterval(() => {
        setExtractionProgress((p) => {
          if (p >= 85) return p
          const remaining = 85 - p
          return p + Math.max(0.3, remaining * 0.04)
        })
      }, 500)

      const res = await fetch("/api/ai/extract-payor-contract", {
        method: "POST",
        body: formData,
      })

      clearInterval(interval)
      setExtractionStep("Processing results...")
      setExtractionProgress(95)

      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || "Extraction failed")
      }

      const { extracted, s3Key } = await res.json()
      if (typeof s3Key === "string" && s3Key) setArchivedS3Key(s3Key)

      if (extracted.payorName) setPayorName(extracted.payorName)
      if (extracted.contractNumber) setContractNumber(extracted.contractNumber)
      if (extracted.effectiveDate) setEffectiveDate(extracted.effectiveDate)
      if (extracted.expirationDate) setExpirationDate(extracted.expirationDate)

      const rates = (extracted.cptRates ?? []).map((r: { cptCode: string; description?: string | null; rate: number; effectiveDate?: string | null }) => ({
        cptCode: r.cptCode,
        description: r.description ?? "",
        rate: r.rate,
        ...(r.effectiveDate ? { effectiveDate: r.effectiveDate } : {}),
      }))
      setExtractedRates(rates)

      const groupers = (extracted.grouperRates ?? []).map(
        (g: { groupNumber: number; description?: string | null; rate: number }) => ({
          grouperName: g.description?.trim() || `Grouper ${g.groupNumber}`,
          rate: g.rate,
          cptCodes: [] as string[],
        }),
      )
      setExtractedGroupers(groupers)
      setRuleForm(
        multiProcedureRuleToForm(multiProcedureRuleFromExtraction(extracted.multiProcedureRules)),
      )
      setExtractionDone(true)

      toast.success(
        `Extracted ${rates.length} CPT rates${groupers.length ? ` and ${groupers.length} grouper rates` : ""} from ${selectedFile.name}`,
      )
    } catch (err) {
      toast.error(clientErrorMessage(err, "Extraction failed"))
    } finally {
      setIsExtracting(false)
    }
  }

  async function handleSaveContract() {
    if (!payorName || !effectiveDate || !expirationDate) {
      toast.error("Please fill in payor name, effective date, and expiration date")
      return
    }

    const rule = multiProcedureRuleFromForm(ruleForm)
    if (!rule.ok) {
      toast.error(rule.error)
      return
    }

    const manualRates = rateText ? parseCPTRatesFromText(rateText) : []
    const allRates = [...extractedRates, ...manualRates]

    const payload: CreatePayorContractInput = {
      payorName,
      payorType,
      facilityId,
      contractNumber,
      effectiveDate,
      expirationDate,
      status: "active",
      cptRates: allRates,
      grouperRates: extractedGroupers,
      multiProcedureRule: rule.rule,
      implantPassthrough: true,
      implantMarkup: 0,
      notes: notes || undefined,
      fileName: selectedFile?.name,
      s3Key: archivedS3Key ?? undefined,
    }

    await createMutation.mutateAsync(payload)
    setShowUploadDialog(false)
    resetForm()
  }

  async function handleAddRates() {
    if (!selectedContractId) {
      toast.error("Please select a contract")
      return
    }

    const manualRates = rateText ? parseCPTRatesFromText(rateText) : []
    const allRates = [...extractedRates, ...manualRates]

    if (allRates.length === 0) {
      toast.error("No rates to import")
      return
    }

    await importRatesMutation.mutateAsync({
      contractId: selectedContractId,
      rates: allRates,
    })
    setShowUploadDialog(false)
    resetForm()
  }

  const pricingContracts = contracts?.filter((c) => c.pricesCases) ?? []
  const activeContracts = contracts?.filter((c) => c.inTermToday) ?? []
  const totalCptRates = pricingContracts.reduce((sum, c) => sum + c.cptRates.length, 0)

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold">Payor Reimbursement Rates</h3>
          <p className="text-sm text-muted-foreground">
            Upload payor contracts to calculate case margins from CPT rates
          </p>
        </div>
        <ReadOnlyGuard title="Read-only access can't add payor contracts">
          <Button onClick={() => setShowUploadDialog(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Add Contract
          </Button>
        </ReadOnlyGuard>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Total Contracts</p>
            <p className="text-2xl font-bold">{pricingContracts.length}</p>
            {contracts && contracts.length > pricingContracts.length ? (
              <p className="text-xs text-muted-foreground">
                plus {contracts.length - pricingContracts.length} not pricing cases
              </p>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Active Contracts</p>
            <p className="text-2xl font-bold text-green-600 dark:text-green-400">
              {activeContracts.length}
            </p>
            <p className="text-xs text-muted-foreground">active and in term today</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Total CPT Rates</p>
            <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">
              {totalCptRates}
            </p>
          </CardContent>
        </Card>
      </div>

      {isLoading ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            Loading contracts...
          </CardContent>
        </Card>
      ) : !contracts || contracts.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <DollarSign className="mx-auto h-10 w-10 text-muted-foreground/50 mb-3" />
            <p className="font-medium">No payor contracts yet</p>
            <p className="text-sm text-muted-foreground mt-1">
              Upload a payor contract PDF to get started with margin analysis
            </p>
            <ReadOnlyGuard title="Read-only access can't add payor contracts">
              <Button className="mt-4" onClick={() => setShowUploadDialog(true)}>
                <Upload className="mr-2 h-4 w-4" />
                Upload Contract
              </Button>
            </ReadOnlyGuard>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {contracts.map((contract) => (
            <Card key={contract.id}>
              <CardContent className="flex items-center justify-between py-4">
                <div className="flex items-center gap-4">
                  <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Building2 className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-medium">{contract.payorName}</p>
                      <Badge
                        variant={contract.status === "active" ? "default" : "secondary"}
                      >
                        {contract.status}
                      </Badge>
                      {!contract.pricesCases ? (
                        <Badge variant="outline">Not pricing cases</Badge>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-3 text-sm text-muted-foreground">
                      <span>{contract.contractNumber}</span>
                      <span className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {contract.effectiveDate.split("T")[0]} — {contract.expirationDate.split("T")[0]}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline">{contract.cptRates.length} CPT rates</Badge>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`View rates for ${contract.payorName}`}
                    onClick={() => {
                      setPreviewContractId(contract.id)
                      setShowPreviewDialog(true)
                    }}
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                  {canMutate && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Edit term and status of ${contract.payorName}`}
                      onClick={() => setEditTermContractId(contract.id)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  )}
                  {canMutate && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Delete ${contract.payorName}`}
                      onClick={() =>
                        setPendingDelete({
                          id: contract.id,
                          payorName: contract.payorName,
                        })
                      }
                      disabled={deleteMutation.isPending}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={showUploadDialog}
        onOpenChange={(open) => {
          setShowUploadDialog(open)
          if (!open) resetForm()
        }}
      >
        <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Payor Contract</DialogTitle>
            <DialogDescription>
              Upload a payor contract PDF for AI extraction or enter rates manually
            </DialogDescription>
          </DialogHeader>

          <Tabs value={uploadTab} onValueChange={(v) => setUploadTab(v as "new" | "add-rates")}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="new">New Contract</TabsTrigger>
              <TabsTrigger value="add-rates">Add to Existing</TabsTrigger>
            </TabsList>

            <TabsContent value="new" className="space-y-4 mt-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Payor Name *</Label>
                  <Input
                    value={payorName}
                    onChange={(e) => setPayorName(e.target.value)}
                    placeholder="e.g., Blue Cross Blue Shield"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Contract Number <span className="text-muted-foreground">(optional)</span></Label>
                  <Input
                    value={contractNumber}
                    onChange={(e) => setContractNumber(e.target.value)}
                    placeholder="Auto-generated if left blank"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Payor Type</Label>
                  <Select value={payorType} onValueChange={(v) => setPayorType(v as typeof payorType)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="commercial">Commercial</SelectItem>
                      <SelectItem value="medicare_advantage">Medicare Advantage</SelectItem>
                      <SelectItem value="medicaid_managed">Medicaid Managed</SelectItem>
                      <SelectItem value="workers_comp">Workers Comp</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div />
                <div className="space-y-2">
                  <Label>Effective Date *</Label>
                  <Input
                    type="date"
                    value={effectiveDate}
                    onChange={(e) => setEffectiveDate(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Expiration Date *</Label>
                  <Input
                    type="date"
                    value={expirationDate}
                    onChange={(e) => setExpirationDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label className="flex items-center gap-2">
                  <ScanText className="h-4 w-4 text-primary" />
                  Upload Contract PDF (AI Extraction)
                </Label>
                <div
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- dropzone wraps non-phrasing/interactive content (Progress progressbar), so a native <button> would be invalid HTML; role="button" + tabIndex + onKeyDown is the accessible pattern.
                  role="button"
                  tabIndex={0}
                  aria-label="Upload contract PDF for AI extraction"
                  className="border-2 border-dashed rounded-lg p-6 text-center cursor-pointer hover:border-primary/50 transition-colors"
                  onClick={() => document.getElementById("payor-contract-file")?.click()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      document.getElementById("payor-contract-file")?.click()
                    }
                  }}
                >
                  {selectedFile ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-center gap-2">
                        <FileText className="h-5 w-5 text-primary" />
                        <span className="font-medium">{selectedFile.name}</span>
                        <span className="text-sm text-muted-foreground">
                          ({(selectedFile.size / 1024).toFixed(1)} KB)
                        </span>
                      </div>
                      {isExtracting && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            {extractionStep}
                          </div>
                          <Progress value={extractionProgress} className="h-2 max-w-xs mx-auto" />
                          <p className="text-xs text-muted-foreground">This may take 1-3 minutes</p>
                        </div>
                      )}
                      {extractionDone && (
                        <div className="flex items-center justify-center gap-2 text-green-600 dark:text-green-400">
                          <CheckCircle2 className="h-4 w-4" />
                          Extracted {extractedRates.length} CPT rates
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <Upload className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
                      <p className="text-sm text-muted-foreground">
                        Drop PDF here or click to browse
                      </p>
                    </>
                  )}
                </div>
                <input
                  type="file"
                  id="payor-contract-file"
                  accept=".pdf,.csv,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) {
                      setSelectedFile(file)
                      setExtractionDone(false)
                      setExtractedRates([])
                    }
                  }}
                />
                {selectedFile && !extractionDone && !isExtracting && (
                  <Button onClick={handleExtract} className="w-full">
                    <ScanText className="mr-2 h-4 w-4" />
                    Extract Rates with AI
                  </Button>
                )}
              </div>

              {extractedRates.length > 0 && (
                <Alert>
                  <CheckCircle2 className="h-4 w-4" />
                  <AlertDescription>
                    Extracted {extractedRates.length} CPT rates. Review below or add more manually.
                  </AlertDescription>
                </Alert>
              )}

              <div className="space-y-2">
                <Label>Manual CPT Rate Entry</Label>
                <Textarea
                  value={rateText}
                  onChange={(e) => setRateText(e.target.value)}
                  placeholder={`Enter CPT rates (one per line):\n99213, Office Visit, 150.00\n27447, Total Knee, 15000.00\n99214, E&M Level 4, 200.00`}
                  rows={4}
                />
                <p className="text-xs text-muted-foreground">
                  Format: CPT Code, Description, Rate (one per line)
                </p>
              </div>

              <MultiProcedureRuleFields
                idPrefix="payor-multiProcedureRule"
                value={ruleForm}
                onChange={setRuleForm}
              />

              <div className="space-y-2">
                <Label>Notes</Label>
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional notes about this contract"
                />
              </div>
            </TabsContent>

            <TabsContent value="add-rates" className="space-y-4 mt-4">
              <div className="space-y-2">
                <Label>Select Contract</Label>
                <Select value={selectedContractId} onValueChange={setSelectedContractId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a contract" />
                  </SelectTrigger>
                  <SelectContent>
                    {contracts?.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.payorName} — {c.contractNumber}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label className="flex items-center gap-2">
                  <ScanText className="h-4 w-4 text-primary" />
                  Upload Rate Schedule (optional)
                </Label>
                <div
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- dropzone container; role="button" + tabIndex + onKeyDown is the accessible pattern for a clickable file-drop region.
                  role="button"
                  tabIndex={0}
                  aria-label="Upload rate schedule PDF or CSV"
                  className="border-2 border-dashed rounded-lg p-4 text-center cursor-pointer hover:border-primary/50 transition-colors"
                  onClick={() => document.getElementById("payor-rates-file")?.click()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      document.getElementById("payor-rates-file")?.click()
                    }
                  }}
                >
                  {selectedFile ? (
                    <div className="flex items-center justify-center gap-2">
                      <FileText className="h-4 w-4 text-primary" />
                      <span className="text-sm font-medium">{selectedFile.name}</span>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">Upload PDF or CSV with rates</p>
                  )}
                </div>
                <input
                  type="file"
                  id="payor-rates-file"
                  accept=".pdf,.csv,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) setSelectedFile(file)
                  }}
                />
                {selectedFile && !extractionDone && !isExtracting && (
                  <Button onClick={handleExtract} size="sm" variant="outline" className="w-full">
                    <ScanText className="mr-2 h-4 w-4" />
                    Extract Rates
                  </Button>
                )}
              </div>

              <div className="space-y-2">
                <Label>Manual Rate Entry</Label>
                <Textarea
                  value={rateText}
                  onChange={(e) => setRateText(e.target.value)}
                  placeholder="99213, Office Visit, 150.00"
                  rows={4}
                />
              </div>
            </TabsContent>
          </Tabs>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowUploadDialog(false)}>
              Cancel
            </Button>
            {uploadTab === "new" ? (
              <Button
                onClick={handleSaveContract}
                disabled={createMutation.isPending}
              >
                {createMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save Contract
              </Button>
            ) : (
              <Button
                onClick={handleAddRates}
                disabled={importRatesMutation.isPending}
              >
                {importRatesMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Import Rates
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {canMutate && editTermContract ? (
        <PayorTermStatusDialog
          key={`${editTermContract.id}:${editTermContract.storedStatus}:${editTermContract.effectiveDate}:${editTermContract.expirationDate}`}
          contract={editTermContract}
          saving={updateMutation.isPending}
          onOpenChange={(open) => {
            if (!open) setEditTermContractId(null)
          }}
          onSave={async (input) => {
            await updateMutation.mutateAsync({ id: editTermContract.id, input })
            setEditTermContractId(null)
          }}
        />
      ) : null}

      <Dialog open={showPreviewDialog} onOpenChange={setShowPreviewDialog}>
        <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{previewContract?.payorName}</DialogTitle>
            <DialogDescription>
              {previewContract?.contractNumber} — {previewContract?.payorType.replace("_", " ")}
            </DialogDescription>
          </DialogHeader>

          {previewContract && (
            <div className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-2 text-sm">
                <div>
                  <span className="text-muted-foreground">Effective:</span>{" "}
                  {previewContract.effectiveDate.split("T")[0]}
                </div>
                <div>
                  <span className="text-muted-foreground">Expires:</span>{" "}
                  {previewContract.expirationDate.split("T")[0]}
                </div>
                <div>
                  <span className="text-muted-foreground">Implant Passthrough:</span>{" "}
                  {previewContract.implantPassthrough ? "Yes" : "No"}
                </div>
                <div>
                  <span className="text-muted-foreground">Implant Markup:</span>{" "}
                  {previewContract.implantMarkup}%
                </div>
                <div className="sm:col-span-2">
                  <span className="text-muted-foreground">Multiple Procedure Rule:</span>{" "}
                  {formatMultiProcedureRule(previewContract.multiProcedureRule)}
                  <span className="text-muted-foreground">
                    {" — "}
                    {multiProcedureRuleCaption(previewContract.multiProcedureRule)}
                  </span>
                </div>
              </div>

              {canMutate && (
                <PreviewRuleEditor
                  key={`${previewContract.id}:${formatMultiProcedureRule(previewContract.multiProcedureRule)}`}
                  stored={previewContract.multiProcedureRule}
                  saving={updateMutation.isPending}
                  onSave={(rule) =>
                    updateMutation.mutate({
                      id: previewContract.id,
                      input: { multiProcedureRule: rule },
                    })
                  }
                />
              )}

              <div>
                <h4 className="font-medium mb-2">CPT Rates ({previewContract.cptRates.length})</h4>
                <ScrollArea className="max-h-[400px]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>CPT Code</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead className="text-right">Rate</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {keyedBy(previewContract.cptRates, (r) => r.cptCode).map(({ key, item: rate }) => (
                        <TableRow key={key}>
                          <TableCell className="tabular-nums">{rate.cptCode}</TableCell>
                          <TableCell>{rate.description ?? "—"}</TableCell>
                          <TableCell className="text-right">
                            ${rate.rate.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </TableCell>
                        </TableRow>
                      ))}
                      {previewContract.cptRates.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={3} className="text-center text-muted-foreground">
                            No CPT rates
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </ScrollArea>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title="Delete payor contract"
        description={`Delete payor contract "${pendingDelete?.payorName ?? ""}" and its CPT rates? Cases linked to it go back to pooled contract rates.`}
        onConfirm={() => {
          if (!pendingDelete) return
          deleteMutation.mutate(pendingDelete.id, {
            onSettled: () => setPendingDelete(null),
          })
        }}
        isLoading={deleteMutation.isPending}
        variant="destructive"
      />
    </div>
  )
}

function PreviewRuleEditor({
  stored,
  saving,
  onSave,
}: {
  stored: MultiProcedureRule | null
  saving: boolean
  onSave: (rule: MultiProcedureRule | null) => void
}) {
  const [form, setForm] = useState<MultiProcedureRuleForm>(() =>
    multiProcedureRuleToForm(stored),
  )
  const result = multiProcedureRuleFromForm(form)
  const changed = result.ok && !sameMultiProcedureRule(result.rule, stored)
  return (
    <div className="space-y-2 rounded-md border p-3">
      <MultiProcedureRuleFields
        idPrefix="preview-multiProcedureRule"
        value={form}
        onChange={setForm}
        disabled={saving}
      />
      {!result.ok && (
        <p className="text-xs text-destructive" role="alert">
          {result.error}
        </p>
      )}
      <div className="flex justify-end">
        <Button
          size="sm"
          disabled={!changed || saving}
          onClick={() => {
            if (result.ok) onSave(result.rule)
          }}
        >
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Save Rule
        </Button>
      </div>
    </div>
  )
}

const PAYOR_CONTRACT_STATUSES = ["active", "expired", "pending", "draft"] as const

const PAYOR_CONTRACT_STATUS_LABELS: Record<string, string> = {
  active: "Active (prices cases)",
  expired: "Expired (prices cases in term)",
  pending: "Pending (does not price cases)",
  draft: "Draft (does not price cases)",
}

export function payorContractStatusLabel(status: string): string {
  return (
    PAYOR_CONTRACT_STATUS_LABELS[status] ??
    status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ")
  )
}

export interface PayorTermStatusForm {
  effectiveDate: string
  expirationDate: string
  status: string
}

export function payorTermStatusInitial(
  contract: Pick<FacilityPayorContract, "effectiveDate" | "expirationDate" | "storedStatus">,
): PayorTermStatusForm {
  return {
    effectiveDate: contract.effectiveDate.slice(0, 10),
    expirationDate: contract.expirationDate.slice(0, 10),
    status: contract.storedStatus,
  }
}

export function payorTermStatusProblem(form: PayorTermStatusForm): string | null {
  if (!form.effectiveDate || !form.expirationDate) {
    return "Enter both an effective and an expiration date."
  }
  if (form.expirationDate < form.effectiveDate) {
    return "The expiration date is before the effective date."
  }
  return null
}

export function payorTermStatusPayload(
  initial: PayorTermStatusForm,
  form: PayorTermStatusForm,
): UpdatePayorContractInput {
  const payload: UpdatePayorContractInput = {}
  if (form.effectiveDate !== initial.effectiveDate) payload.effectiveDate = form.effectiveDate
  if (form.expirationDate !== initial.expirationDate) payload.expirationDate = form.expirationDate
  if (form.status !== initial.status) payload.status = form.status
  return payload
}

function PayorTermStatusDialog({
  contract,
  saving,
  onOpenChange,
  onSave,
}: {
  contract: FacilityPayorContract
  saving: boolean
  onOpenChange: (open: boolean) => void
  onSave: (input: UpdatePayorContractInput) => Promise<void>
}) {
  const initial = payorTermStatusInitial(contract)
  const [form, setForm] = useState<PayorTermStatusForm>(initial)
  const problem = payorTermStatusProblem(form)
  const payload = payorTermStatusPayload(initial, form)
  const changed = Object.keys(payload).length > 0
  const statusOptions = (PAYOR_CONTRACT_STATUSES as readonly string[]).includes(initial.status)
    ? [...PAYOR_CONTRACT_STATUSES]
    : [...PAYOR_CONTRACT_STATUSES, initial.status]

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit term and status</DialogTitle>
          <DialogDescription>
            {contract.payorName} — {contract.contractNumber}. Only active and expired contracts
            price cases, and a linked case is priced only when its surgery date is inside the
            term.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="payor-term-effective">Effective date</Label>
            <Input
              id="payor-term-effective"
              type="date"
              value={form.effectiveDate}
              onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="payor-term-expiration">Expiration date</Label>
            <Input
              id="payor-term-expiration"
              type="date"
              value={form.expirationDate}
              onChange={(e) => setForm({ ...form, expirationDate: e.target.value })}
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="payor-term-status">Stored status</Label>
            <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger id="payor-term-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statusOptions.map((s) => (
                  <SelectItem key={s} value={s}>
                    {payorContractStatusLabel(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        {problem ? (
          <p className="text-xs text-destructive" role="alert">
            {problem}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            disabled={!changed || problem !== null || saving}
            onClick={() => {
              void onSave(payload).catch(() => undefined)
            }}
          >
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
