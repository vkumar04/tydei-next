"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useState, useRef, useEffect, useCallback } from "react"
import { Upload, Loader2, Sparkles, FileText, Cpu, ChevronDown, AlertTriangle } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Textarea } from "@/components/ui/textarea"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { AIExtractReview } from "@/components/contracts/ai-extract-review"
import type { ExtractedContractData } from "@/lib/ai/schemas"
import type { ContractWarning } from "@/lib/ai/cross-field-warnings"
import type { ContractPricingItem } from "@/lib/actions/pricing-files"
import { toast } from "sonner"

interface AIExtractDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onExtracted: (data: ExtractedContractData, s3Key?: string, fileName?: string, pricingItems?: ContractPricingItem[], pricingCategories?: string[]) => void
  initialFile?: File | null
  lockedVendorName?: string
}

type Stage = "upload" | "extracting" | "review" | "error"

const STEPS = [
  { label: "Uploading document", icon: Upload, target: 15 },
  { label: "Reading contract PDF", icon: FileText, target: 50 },
  { label: "Structuring extracted data", icon: Cpu, target: 85 },
] as const

export function AIExtractDialog({
  open,
  onOpenChange,
  onExtracted,
  initialFile,
  lockedVendorName,
}: AIExtractDialogProps) {
  const [stage, setStage] = useState<Stage>("upload")
  const [progress, setProgress] = useState(0)
  const [stepIndex, setStepIndex] = useState(0)
  const [extracted, setExtracted] = useState<ExtractedContractData | null>(null)
  const [s3Key, setS3Key] = useState<string | null>(null)
  const [reviewWarnings, setReviewWarnings] = useState<ContractWarning[]>([])
  const [confidence, setConfidence] = useState(0)
  const [error, setError] = useState("")
  const [fileName, setFileName] = useState("")
  const [lastFile, setLastFile] = useState<File | null>(null)
  const [userInstructions, setUserInstructions] = useState("")
  const [instructionsOpen, setInstructionsOpen] = useState(false)
  const [fileSizeWarning, setFileSizeWarning] = useState("")
  const [confirmReadAll, setConfirmReadAll] = useState(false)
  const [rerunError, setRerunError] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const processedInitialFileRef = useRef<File | null>(null)

  const quickFillExamples = [
    "This is a usage-based rebate contract",
    "Extract tier thresholds and rebate percentages",
    "Focus on product categories and pricing tiers",
    "This contract has capital equipment commitments",
  ]

  const stopTick = useCallback(() => {
    if (tickRef.current) {
      clearInterval(tickRef.current)
      tickRef.current = null
    }
  }, [])

  useEffect(() => {
    if (stage !== "extracting") {
      stopTick()
      return
    }
    tickRef.current = setInterval(() => {
      setProgress((p) => {
        const target = STEPS[stepIndex]?.target ?? 90
        if (p >= target) return p
        const remaining = target - p
        const increment = Math.max(0.3, remaining * 0.04)
        return Math.min(target, p + increment)
      })
    }, 500)
    return stopTick
  }, [stage, stepIndex, stopTick])

  async function handleFile(
    file: File,
    rerun: { readAllPages?: boolean; reuseS3Key?: string | null } = {},
  ) {
    const MAX_WARN_SIZE = 4 * 1024 * 1024
    if (file.size > MAX_WARN_SIZE) {
      const sizeMB = (file.size / (1024 * 1024)).toFixed(1)
      setFileSizeWarning(
        `This file is large (${sizeMB} MB). AI extraction may take longer than usual.`
      )
    } else {
      setFileSizeWarning("")
    }

    const previous =
      rerun.readAllPages && extracted ? { extracted, reviewWarnings, confidence } : null
    setRerunError("")
    setStage("extracting")
    setProgress(0)
    setStepIndex(0)
    setFileName(file.name)
    setLastFile(file)

    try {
      const formData = new FormData()
      formData.append("file", file)
      if (rerun.readAllPages) formData.append("readAllPages", "1")
      if (rerun.reuseS3Key) formData.append("reuseS3Key", rerun.reuseS3Key)
      if (userInstructions.trim()) {
        formData.append("userInstructions", userInstructions.trim())
      }

      setStepIndex(0)
      setProgress(10)

      setStepIndex(1)

      const res = await fetch("/api/ai/extract-contract/stream", {
        method: "POST",
        body: formData,
      })

      setStepIndex(2)
      setProgress(40)

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as
          | { error?: string; details?: string }
          | null
        const head = body?.error ?? "Extraction failed"
        const tail = body?.details ? ` — ${body.details}` : ""
        throw new Error(`${head}${tail}`)
      }
      if (!res.body) throw new Error("No response stream")

      const headerS3Key = res.headers.get("X-S3-Key") || undefined

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      let lastValid: { extracted?: unknown; confidence?: number; s3Key?: string; cached?: boolean; reviewWarnings?: ContractWarning[] } | null = null

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        try {
          const parsed = JSON.parse(buffer)
          if (parsed && typeof parsed === "object") {
            if ("streamError" in parsed && typeof parsed.streamError === "string") {
              throw new Error(`AI extractor error: ${parsed.streamError}`)
            }
            if ("extracted" in parsed) {
              lastValid = parsed
            } else {
              lastValid = { extracted: parsed }
            }
            if (lastValid?.extracted) {
              setExtracted(lastValid.extracted as ExtractedContractData)
            }
            const pct = Math.min(95, 40 + (buffer.length / 8000) * 50)
            setProgress(Math.round(pct))
          }
        } catch (parseOrSentinelErr) {
          if (
            parseOrSentinelErr instanceof Error &&
            parseOrSentinelErr.message.startsWith("AI extractor error:")
          ) {
            throw parseOrSentinelErr
          }
        }
      }

      if (!lastValid) {
        const stem = (fileName ?? "")
          .replace(/\.[^./]+$/, "")
          .replace(/[_-]+/g, " ")
          .trim()
        if (!stem) throw new Error("Empty response from extractor")
        const leading = stem.split(/\s+/)[0] ?? ""
        lastValid = {
          extracted: {
            contractName: stem,
            vendorName: leading,
            contractType: "usage",
            effectiveDate: null,
            expirationDate: null,
            terms: [],
          } as unknown as ExtractedContractData,
          confidence: 0,
        }
        toast.warning(
          "AI extractor returned no usable data. Filled in from the filename — review every field before saving.",
        )
      }

      if (lastValid.extracted && typeof lastValid.extracted === "object") {
        const e = lastValid.extracted as ExtractedContractData
        const stem = (fileName ?? "")
          .replace(/\.[^./]+$/, "")
          .replace(/[_-]+/g, " ")
          .trim()
        if (stem) {
          if (!e.contractName || !e.contractName.trim()) {
            e.contractName = stem
          }
          if (!e.vendorName || !e.vendorName.trim()) {
            const leading = stem.split(/\s+/)[0]
            if (leading) e.vendorName = leading
          }
          setExtracted(e)
        }
      }

      setProgress(100)
      setS3Key(lastValid.s3Key ?? headerS3Key ?? null)
      setReviewWarnings(Array.isArray(lastValid.reviewWarnings) ? lastValid.reviewWarnings : [])
      setConfidence(lastValid.confidence ?? 0.9)
      setStage("review")
    } catch (err) {
      const message =
        clientErrorMessage(err, "Failed to extract contract data. Please try again.")
      if (previous) {
        setExtracted(previous.extracted)
        setReviewWarnings(previous.reviewWarnings)
        setConfidence(previous.confidence)
        setRerunError(message)
        setStage("review")
        return
      }
      setError(message)
      setStage("error")
    }
  }

  useEffect(() => {
    if (!open) {
      processedInitialFileRef.current = null
      return
    }
    if (
      initialFile &&
      processedInitialFileRef.current !== initialFile &&
      stage === "upload"
    ) {
      processedInitialFileRef.current = initialFile
      void handleFile(initialFile)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialFile, stage])

  function handleAccept(data: ExtractedContractData, pricingItems?: ContractPricingItem[], pricingCategories?: string[]) {
    onExtracted(data, s3Key ?? undefined, fileName || undefined, pricingItems, pricingCategories)
    onOpenChange(false)
    setStage("upload")
    setExtracted(null)
    setS3Key(null)
    setFileSizeWarning("")
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-5" /> AI Contract Extraction
          </DialogTitle>
          <DialogDescription>
            Upload a PDF to auto-fill the contract fields.
          </DialogDescription>
        </DialogHeader>

        <input
          ref={inputRef}
          type="file"
          accept=".pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) handleFile(file)
          }}
        />

        {stage === "upload" && (
          <div className="flex flex-col items-center gap-4 py-8">
            <p className="text-sm text-muted-foreground">
              Upload a contract document and AI will extract the key fields
            </p>
            <Button onClick={() => inputRef.current?.click()}>
              <Upload className="size-4" /> Upload Contract (PDF)
            </Button>

            <Collapsible
              open={instructionsOpen}
              onOpenChange={setInstructionsOpen}
              className="w-full max-w-md"
            >
              <CollapsibleTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="flex items-center gap-2 text-muted-foreground mx-auto"
                >
                  <ChevronDown
                    className={`size-4 transition-transform ${instructionsOpen ? "rotate-180" : ""}`}
                  />
                  AI Instructions (optional)
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-3 space-y-3">
                <Textarea
                  placeholder="Add hints to guide the AI extraction..."
                  value={userInstructions}
                  onChange={(e) => setUserInstructions(e.target.value)}
                  rows={3}
                  className="text-sm"
                />
                <div className="flex flex-wrap gap-2">
                  {quickFillExamples.map((example) => (
                    <Button
                      key={example}
                      variant="outline"
                      size="sm"
                      className="text-xs h-7"
                      onClick={() => setUserInstructions(example)}
                    >
                      {example}
                    </Button>
                  ))}
                </div>
              </CollapsibleContent>
            </Collapsible>
          </div>
        )}

        {stage === "extracting" && (
          <div className="flex flex-col items-center gap-6 py-8">
            {fileName && (
              <p className="text-xs text-muted-foreground truncate max-w-xs">{fileName}</p>
            )}
            {fileSizeWarning && (
              <Alert className="border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200 max-w-sm">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription>{fileSizeWarning}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-col gap-3 w-72">
              {STEPS.map((step, i) => {
                const StepIcon = step.icon
                const isActive = i === stepIndex
                const isDone = i < stepIndex
                return (
                  <div key={step.label} className={`flex items-center gap-3 text-sm transition-opacity ${isActive ? "opacity-100" : isDone ? "opacity-50" : "opacity-30"}`}>
                    {isActive ? (
                      <Loader2 className="size-4 animate-spin text-primary shrink-0" />
                    ) : isDone ? (
                      <StepIcon className="size-4 text-emerald-500 shrink-0" />
                    ) : (
                      <StepIcon className="size-4 shrink-0" />
                    )}
                    <span className={isActive ? "font-medium" : ""}>{step.label}</span>
                  </div>
                )
              })}
            </div>
            <Progress value={progress} className="h-2 w-72" />
            <p className="text-xs text-muted-foreground">This may take 1-3 minutes for large documents</p>
          </div>
        )}

        {stage === "review" && rerunError && (
          <Alert variant="destructive" data-testid="read-all-pages-error">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>
              Reading all pages failed: {rerunError} The first extraction is shown below, without
              the edits made before the re-run.
            </AlertDescription>
          </Alert>
        )}

        {stage === "review" && extracted && (
          <AIExtractReview
            extracted={extracted}
            confidence={confidence}
            onAccept={handleAccept}
            lockedVendorName={lockedVendorName}
            reviewWarnings={reviewWarnings}
            onReadAllPages={lastFile ? () => setConfirmReadAll(true) : undefined}
          />
        )}

        <AlertDialog open={confirmReadAll} onOpenChange={setConfirmReadAll}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Read all pages?</AlertDialogTitle>
              <AlertDialogDescription>
                The document is read again from the first page, which can take a few minutes.
                Any edits you made in this review will be lost.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep my edits</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  if (lastFile) void handleFile(lastFile, { readAllPages: true, reuseS3Key: s3Key })
                }}
              >
                Discard edits and read all pages
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {stage === "error" && (
          <div className="flex flex-col items-center gap-4 py-8">
            <p className="text-sm text-destructive text-center max-w-md break-words">
              {error}
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setStage("upload")
                setError("")
              }}
            >
              Try Again
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
