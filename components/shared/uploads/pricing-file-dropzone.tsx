"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { keyedBy } from "@/lib/utils/keyed-list"
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react"
import { useImperativeHandle } from "react"
import { toast } from "sonner"
import { Loader2, CheckCircle2, FileSpreadsheet, AlertTriangle } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { readPricingRows } from "./read-tabular-file"
import {
  resolveMapping,
  mappingNeedsAttention,
  type MappingProvenanceMap,
  type ResolvedMapping,
  type UploadFieldSpec,
} from "./field-spec"
import { logUploadHeaderEvent } from "@/lib/actions/upload-telemetry"

const NOT_IN_FILE = "__not_in_file__"

export interface PricingFileDropzoneHandle {
  openWithFile: (file: File) => void
  openFilePicker: () => void
}

export interface PricingFileDropzoneProps {
  specs: UploadFieldSpec[]
  surface: string
  accept?: string
  trigger?: ReactNode | null
  onImport: (
    rows: Record<string, string>[],
    mapping: ResolvedMapping,
    meta: { fileName: string; headers: string[] },
    reportProgress: (done: number, total: number) => void,
  ) => Promise<void> | void
  confirmCopy?: (
    rows: Record<string, string>[],
    mapping: ResolvedMapping,
  ) => string
  validate?: (mapping: ResolvedMapping) => string | null
  disabled?: boolean
  triggerLabel?: string
  triggerHint?: string
  ref?: Ref<PricingFileDropzoneHandle>
}

interface PendingFile {
  fileName: string
  headers: string[]
  rows: Record<string, string>[]
  auto: ResolvedMapping
  autoProvenance: MappingProvenanceMap
  missingAutoRequired: string[]
  detectionMiss: boolean
}

const PREVIEW_ROWS = 5

export function PricingFileDropzone({
  specs,
  surface,
  accept = ".csv,.txt,.xlsx,.xls",
  trigger,
  onImport,
  confirmCopy,
  validate,
  disabled = false,
  triggerLabel,
  triggerHint,
  ref,
}: PricingFileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [parsing, setParsing] = useState(false)
  const [importing, setImporting] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [pending, setPending] = useState<PendingFile | null>(null)
  const [mapping, setMapping] = useState<ResolvedMapping>({})
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(
    null,
  )

  const toastLabel = useMemo(() => surface.replace(/-/g, " "), [surface])

  const allowedExts = useMemo(
    () =>
      accept
        .split(",")
        .map((a) => a.trim().replace(/^\./, "").toLowerCase())
        .filter(Boolean),
    [accept],
  )

  const fireTelemetry = useCallback(
    (input: {
      fileName: string
      headers: string[]
      auto: ResolvedMapping
      provenance: MappingProvenanceMap
      finalMapping?: ResolvedMapping | null
      missingRequired: string[]
      outcome: "auto" | "manual_fix" | "abandoned"
    }) => {
      void logUploadHeaderEvent({
        surface,
        fileName: input.fileName,
        headers: input.headers,
        autoMapping: input.auto,
        provenance: input.provenance,
        finalMapping: input.finalMapping ?? null,
        missingRequired: input.missingRequired,
        outcome: input.outcome,
      }).catch(() => {})
    },
    [surface],
  )

  const handleFile = useCallback(
    async (file: File, imperative: boolean) => {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? ""
      if (!allowedExts.includes(ext)) {
        toast.error(
          `${toastLabel}: unsupported file type ".${ext}" — expected ${accept}`,
        )
        return
      }
      setParsing(true)
      try {
        const { headers, rows } = await readPricingRows(file)
        if (headers.length === 0 || rows.length === 0) {
          toast.error(
            `${toastLabel}: the file has no data rows — check it has a header row plus at least one data row.`,
          )
          return
        }
        const {
          mapping: auto,
          missingRequired,
          provenance,
        } = resolveMapping(headers, specs)
        const detectionMiss = mappingNeedsAttention({
          imperative,
          missingRequired,
          provenance,
        })
        if (detectionMiss) {
          fireTelemetry({
            fileName: file.name,
            headers,
            auto,
            provenance,
            missingRequired,
            outcome: "auto",
          })
        }
        setMapping(auto)
        setPending({
          fileName: file.name,
          headers,
          rows,
          auto,
          autoProvenance: provenance,
          missingAutoRequired: missingRequired,
          detectionMiss,
        })
      } catch (err) {
        toast.error(
          `${toastLabel}: failed to parse the file — ${
            clientErrorMessage(err, "unknown error")
          }`,
        )
      } finally {
        setParsing(false)
      }
    },
    [accept, allowedExts, fireTelemetry, specs, toastLabel],
  )

  useImperativeHandle(
    ref,
    () => ({
      openWithFile: (file: File) => {
        void handleFile(file, true)
      },
      openFilePicker: () => inputRef.current?.click(),
    }),
    [handleFile],
  )

  const missingRequiredNow = useMemo(
    () => specs.filter((s) => s.required && mapping[s.key] === null),
    [specs, mapping],
  )
  const validateError = useMemo(
    () => (pending ? (validate?.(mapping) ?? null) : null),
    [pending, validate, mapping],
  )
  const userChangedMapping = useMemo(
    () =>
      pending !== null &&
      specs.some((s) => mapping[s.key] !== pending.auto[s.key]),
    [pending, specs, mapping],
  )
  const hasFuzzyBestGuess = useMemo(
    () =>
      pending !== null &&
      specs.some(
        (s) =>
          pending.autoProvenance[s.key] === "fuzzy" &&
          mapping[s.key] === pending.auto[s.key],
      ),
    [pending, specs, mapping],
  )
  const headerOptions = useMemo(
    () =>
      pending
        ? Array.from(new Set(pending.headers.filter((h) => h.trim() !== "")))
        : [],
    [pending],
  )
  const mappedSpecs = useMemo(
    () => specs.filter((s) => mapping[s.key] !== null),
    [specs, mapping],
  )
  const confirmText = useMemo(
    () =>
      pending && confirmCopy ? confirmCopy(pending.rows, mapping) : null,
    [pending, confirmCopy, mapping],
  )
  const blocked = missingRequiredNow.length > 0 || validateError !== null

  const closeDiscarding = useCallback(() => {
    if (pending?.detectionMiss) {
      fireTelemetry({
        fileName: pending.fileName,
        headers: pending.headers,
        auto: pending.auto,
        provenance: pending.autoProvenance,
        finalMapping: mapping,
        missingRequired: pending.missingAutoRequired,
        outcome: "abandoned",
      })
    }
    setPending(null)
  }, [pending, mapping, fireTelemetry])

  const handleImport = useCallback(async () => {
    if (!pending || blocked) return
    setImporting(true)
    setProgress(null)
    try {
      if (userChangedMapping) {
        fireTelemetry({
          fileName: pending.fileName,
          headers: pending.headers,
          auto: pending.auto,
          provenance: pending.autoProvenance,
          finalMapping: mapping,
          missingRequired: pending.missingAutoRequired,
          outcome: "manual_fix",
        })
      }
      await onImport(
        pending.rows,
        mapping,
        { fileName: pending.fileName, headers: pending.headers },
        (done, total) => setProgress({ done, total }),
      )
      setPending(null)
    } catch (err) {
      toast.error(
        `${toastLabel}: import failed — ${
          clientErrorMessage(err, "unknown error")
        }`,
      )
    } finally {
      setImporting(false)
      setProgress(null)
    }
  }, [
    pending,
    blocked,
    userChangedMapping,
    fireTelemetry,
    mapping,
    onImport,
    toastLabel,
  ])

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file) void handleFile(file, false)
        }}
      />

      {trigger === null ? null : (
        <div
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- drag-and-drop zone: must stay a <div> to carry onDragOver/onDragLeave/onDrop and nested content; role="button"+tabIndex+onKeyDown give it button semantics.
          role="button"
          tabIndex={disabled ? -1 : 0}
          aria-disabled={disabled || parsing}
          onClick={() => {
            if (!disabled && !parsing) inputRef.current?.click()
          }}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !disabled && !parsing) {
              e.preventDefault()
              inputRef.current?.click()
            }
          }}
          onDragOver={(e) => {
            e.preventDefault()
            if (!disabled && !parsing) setIsDragging(true)
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setIsDragging(false)
            if (disabled || parsing) return
            const file = e.dataTransfer.files[0]
            if (file) void handleFile(file, false)
          }}
          className={trigger !== undefined ? "contents" : undefined}
        >
          {trigger !== undefined ? (
            trigger
          ) : (
            <div
              className={`rounded-lg border-2 border-dashed p-6 text-center transition-colors ${
                isDragging
                  ? "border-primary bg-primary/5"
                  : "border-muted-foreground/25 hover:border-primary/50"
              } ${disabled || parsing ? "opacity-60 cursor-wait" : "cursor-pointer"}`}
            >
              {parsing ? (
                <Loader2 className="mx-auto h-6 w-6 animate-spin text-primary" />
              ) : (
                <div className="space-y-1">
                  <FileSpreadsheet className="mx-auto h-6 w-6 text-muted-foreground" />
                  <p className="text-sm font-medium">
                    {triggerLabel ?? "Upload file"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {triggerHint ?? `drop or click to browse (${accept})`}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && !importing) closeDiscarding()
        }}
      >
        <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Map columns — {pending?.fileName}</DialogTitle>
            <DialogDescription>
              Match each field to a column from your file, then review the
              preview and import.
            </DialogDescription>
          </DialogHeader>

          {pending ? (
            <div className="space-y-4">
              {pending.missingAutoRequired.length === 0 &&
              !pending.detectionMiss ? (
                <p className="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  All columns detected automatically — review and import.
                </p>
              ) : pending.missingAutoRequired.length === 0 &&
                hasFuzzyBestGuess ? (
                <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  Some columns were matched by best guess — verify the
                  highlighted rows below before importing.
                </p>
              ) : pending.missingAutoRequired.length === 0 ? (
                <p className="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  All required columns detected — review the mapping below.
                </p>
              ) : (
                <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  Some columns couldn&rsquo;t be detected automatically — map
                  them below.
                </p>
              )}

              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Field</TableHead>
                      <TableHead>Column in your file</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {specs.map((spec) => {
                      const requiredAndMissing =
                        spec.required && mapping[spec.key] === null
                      const isFuzzyBestGuess =
                        pending.autoProvenance[spec.key] === "fuzzy" &&
                        mapping[spec.key] === pending.auto[spec.key]
                      return (
                        <TableRow key={spec.key}>
                          <TableCell className="font-medium">
                            {spec.label}
                            {spec.required ? (
                              <span className="text-destructive"> *</span>
                            ) : null}
                            {isFuzzyBestGuess ? (
                              <span className="mt-1 flex w-fit items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-400">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                Best guess — verify
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <Select
                              value={mapping[spec.key] ?? NOT_IN_FILE}
                              onValueChange={(v) =>
                                setMapping((prev) => ({
                                  ...prev,
                                  [spec.key]: v === NOT_IN_FILE ? null : v,
                                }))
                              }
                            >
                              <SelectTrigger
                                className={`w-full max-w-xs ${
                                  requiredAndMissing
                                    ? "border-destructive text-destructive"
                                    : ""
                                }`}
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={NOT_IN_FILE}>
                                  Not in this file
                                </SelectItem>
                                {headerOptions.map((h) => (
                                  <SelectItem key={h} value={h}>
                                    {h}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            {requiredAndMissing ? (
                              <p className="mt-1 text-xs text-destructive">
                                Required — pick the matching column.
                              </p>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>

              {validateError ? (
                <p className="flex items-start gap-1.5 text-sm text-destructive">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {validateError}
                </p>
              ) : null}

              {mappedSpecs.length > 0 ? (
                <div>
                  <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                    Preview — first {Math.min(PREVIEW_ROWS, pending.rows.length)}{" "}
                    of {pending.rows.length.toLocaleString()} rows
                  </p>
                  <div className="overflow-x-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          {mappedSpecs.map((spec) => (
                            <TableHead key={spec.key} className="whitespace-nowrap">
                              <span className="block">{spec.label}</span>
                              <span className="block text-[10px] font-normal text-muted-foreground">
                                {mapping[spec.key]}
                              </span>
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {keyedBy(pending.rows.slice(0, PREVIEW_ROWS), (row) => JSON.stringify(row)).map(({ key, item: row }) => (
                          <TableRow key={key}>
                            {mappedSpecs.map((spec) => (
                              <TableCell
                                key={spec.key}
                                className="max-w-48 truncate whitespace-nowrap text-xs"
                              >
                                {row[mapping[spec.key] ?? ""] ?? ""}
                              </TableCell>
                            ))}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              ) : null}

              {confirmText ? (
                <p className="text-sm text-muted-foreground">{confirmText}</p>
              ) : null}

              {importing && progress ? (
                <div className="space-y-1.5">
                  <Progress
                    value={
                      progress.total > 0
                        ? (progress.done / progress.total) * 100
                        : 0
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    Importing… {progress.done.toLocaleString()} of{" "}
                    {progress.total.toLocaleString()} rows
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          <DialogFooter>
            <Button
              variant="outline"
              disabled={importing}
              onClick={closeDiscarding}
            >
              Cancel
            </Button>
            <Button disabled={blocked || importing} onClick={handleImport}>
              {importing ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  Importing…
                </>
              ) : (
                "Import"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
