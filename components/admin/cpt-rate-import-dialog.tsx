"use client"

import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Loader2, Upload } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  importCPTRates,
  previewCPTRateFile,
  type AdminCptRatePreview,
  type AdminImportCptRatesResult,
} from "@/lib/actions/admin/payor-contracts"
import type { SafeResult } from "@/lib/actions/safe-result"
import { clientErrorMessage } from "@/lib/action-result"
import { queryKeys } from "@/lib/query-keys"
import { formatCalendarDate, formatCurrency } from "@/lib/formatting"
import { keyedBy } from "@/lib/utils/keyed-list"
import { MAX_CPT_RATE_FILE_BYTES } from "@/lib/case-costing/cpt-rate-file"
import { cptRateImportSummary, CPT_RATE_IMPORT_MODE_NOTE } from "./cpt-rate-import-copy"

const PREVIEW_ROWS = 50

function unwrap<T>(result: SafeResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

interface CptRateImportDialogProps {
  contract: { id: string; payorName: string; facilityName: string } | null
  onOpenChange: (open: boolean) => void
}

export function CptRateImportDialog({ contract, onOpenChange }: CptRateImportDialogProps) {
  return (
    <Dialog open={!!contract} onOpenChange={onOpenChange}>
      <DialogContent className="w-full max-w-[calc(100vw-2rem)] sm:max-w-3xl max-h-[85vh] overflow-y-auto">
        {contract && (
          <CptRateImportForm
            key={contract.id}
            contract={contract}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function CptRateImportForm({
  contract,
  onDone,
}: {
  contract: { id: string; payorName: string; facilityName: string }
  onDone: () => void
}) {
  const qc = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<AdminCptRatePreview | null>(null)

  const previewMut = useMutation({
    mutationFn: async (f: File) => {
      const form = new FormData()
      form.append("file", f)
      return unwrap(await previewCPTRateFile(contract.id, form))
    },
    onSuccess: setPreview,
    onError: (err) => {
      setPreview(null)
      toast.error(`Could not read the rate file: ${clientErrorMessage(err, "unexpected error")}`)
    },
  })

  const importMut = useMutation({
    mutationFn: async (p: AdminCptRatePreview): Promise<AdminImportCptRatesResult> =>
      unwrap(
        await importCPTRates(contract.id, p.rates, {
          skippedInFile: p.skippedCount,
          duplicateKeysInFile: p.duplicateKeysInFile,
        }),
      ),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.payorContracts() })
      toast.success(cptRateImportSummary(result))
      onDone()
    },
    onError: (err) => {
      toast.error(`Could not import rates: ${clientErrorMessage(err, "unexpected error")}`)
    },
  })

  const inputId = `cpt-rate-file-${contract.id}`
  const busy = previewMut.isPending || importMut.isPending

  return (
    <>
      <DialogHeader>
        <DialogTitle>Import CPT rates</DialogTitle>
        <DialogDescription>
          {`${contract.payorName} at ${contract.facilityName}. Upload a .csv or .xlsx file with a CPT code column and a rate column; description and effective date columns are optional.`}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-2">
        <Label htmlFor={inputId}>Rate file</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id={inputId}
            type="file"
            accept=".csv,.xlsx"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null)
              setPreview(null)
            }}
          />
          <Button
            type="button"
            variant="outline"
            disabled={!file || busy}
            onClick={() => {
              if (!file) return
              if (file.size > MAX_CPT_RATE_FILE_BYTES) {
                toast.error(
                  `The file is too large; rate files can be at most ${MAX_CPT_RATE_FILE_BYTES / (1024 * 1024)} MB.`,
                )
                return
              }
              previewMut.mutate(file)
            }}
          >
            {previewMut.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Upload className="mr-2 h-4 w-4" />
            )}
            Preview
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">{CPT_RATE_IMPORT_MODE_NOTE}</p>
      </div>

      {preview && (
        <div className="space-y-3">
          <Alert>
            <AlertDescription>
              <span className="block">
                {`${preview.rates.length} rate${preview.rates.length === 1 ? "" : "s"} read from ${preview.fileName}: ${preview.wouldAdd} new, ${preview.wouldReplace} replacing an existing rate. The contract has ${preview.existingTotal} rate${preview.existingTotal === 1 ? "" : "s"} today.`}
              </span>
              {preview.skippedCount > 0 && (
                <span className="block">
                  {`${preview.skippedCount} row${preview.skippedCount === 1 ? "" : "s"} skipped.`}
                </span>
              )}
              {preview.duplicateKeysInFile > 0 && (
                <span className="block">
                  {`${preview.duplicateKeysInFile} row${preview.duplicateKeysInFile === 1 ? " repeats" : "s repeat"} a CPT code and effective date earlier in the file; the last one is kept.`}
                </span>
              )}
              <span className="block text-muted-foreground">
                {`Columns: CPT "${preview.columns.cptCode}", rate "${preview.columns.rate}"${preview.columns.description ? `, description "${preview.columns.description}"` : ""}${preview.columns.effectiveDate ? `, effective date "${preview.columns.effectiveDate}"` : ""}.`}
              </span>
            </AlertDescription>
          </Alert>

          {preview.skipped.length > 0 && (
            <ul className="max-h-24 overflow-y-auto text-sm text-muted-foreground">
              {preview.skipped.map((s) => (
                <li key={s.line}>{`Row ${s.line}: ${s.reason}`}</li>
              ))}
            </ul>
          )}

          <div className="rounded-md border max-h-72 overflow-y-auto">
            <Table>
              <TableHeader className="sticky top-0 bg-background">
                <TableRow>
                  <TableHead>CPT Code</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead>Effective</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {keyedBy(preview.rates.slice(0, PREVIEW_ROWS), (r) => `${r.cptCode}|${r.effectiveDate ?? ""}`).map(({ key, item: r }) => (
                  <TableRow key={key}>
                    <TableCell className="tabular-nums">{r.cptCode}</TableCell>
                    <TableCell>{r.description ?? "—"}</TableCell>
                    <TableCell className="text-right">{formatCurrency(r.rate, true)}</TableCell>
                    <TableCell>{formatCalendarDate(r.effectiveDate)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {preview.rates.length > PREVIEW_ROWS && (
            <p className="text-sm text-muted-foreground">
              {`Showing the first ${PREVIEW_ROWS} of ${preview.rates.length} rates.`}
            </p>
          )}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={importMut.isPending}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={!preview || preview.rates.length === 0 || busy}
          onClick={() => preview && importMut.mutate(preview)}
        >
          {importMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {preview ? `Import ${preview.rates.length} rate${preview.rates.length === 1 ? "" : "s"}` : "Import rates"}
        </Button>
      </DialogFooter>
    </>
  )
}
