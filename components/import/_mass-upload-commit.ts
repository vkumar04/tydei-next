import { clientErrorMessage } from "@/lib/action-result"
import { ingestExtractedContracts } from "@/lib/actions/imports/contract-import"
import { ingestExtractedInvoices } from "@/lib/actions/imports/invoice-import"
import { postImportForm } from "@/lib/api/post-import"
import { warnRecomputeFailures } from "@/hooks/recompute-failures-toast"
import type { RichContractExtractData } from "@/lib/ai/schemas"
import type { QueuedDocument } from "./_mass-upload-types"

export interface CommitResult {
  totalCreated: number
  totalFailed: number
  errorMessages: string[]
  warningMessages: string[]
  groupCounts: {
    contracts: number
    invoices: number
    caseData: number
    caseProcedures: number
    caseSupplies: number
    cog: number
    pricing: number
  }
}

interface CaseCostingResult {
  created: number
  updated?: number
  failed: number
  errors: string[]
}

function errorText(err: unknown): string {
  return clientErrorMessage(err, String(err))
}

export async function commitCompletedDocuments(
  completed: QueuedDocument[]
): Promise<CommitResult> {
  const contractDocs = completed.filter(
    (d) =>
      (d.classification?.type === "contract" ||
        d.classification?.type === "amendment") &&
      d.extracted !== null
  )
  const invoiceDocs = completed.filter(
    (d) => d.classification?.type === "invoice"
  )
  const caseDataDocs = completed.filter(
    (d) => d.classification?.type === "case_data"
  )
  const caseProcedureDocs = completed.filter(
    (d) => d.classification?.type === "case_procedures"
  )
  const caseSupplyDocs = completed.filter(
    (d) => d.classification?.type === "case_supplies"
  )
  const cogDocs = completed.filter(
    (d) =>
      d.classification?.type === "cog_data" ||
      d.classification?.type === "cog_report"
  )
  const pricingDocs = completed.filter(
    (d) =>
      d.classification?.type === "pricing_file" ||
      d.classification?.type === "pricing_schedule"
  )

  let totalCreated = 0
  let totalFailed = 0
  const errorMessages: string[] = []
  const warningMessages: string[] = []

  if (contractDocs.length > 0) {
    try {
      const result = await ingestExtractedContracts(
        contractDocs.map((d) => ({
          extracted: d.extracted as unknown as RichContractExtractData,
          sourceFilename: d.file.name,
        }))
      )
      totalCreated += result.created
      totalFailed += result.failed
      for (const r of result.results) {
        if (!r.ok) errorMessages.push(`${r.name}: ${r.error}`)
        else for (const w of r.warnings ?? []) warningMessages.push(`${r.name}: ${w}`)
      }
      warnRecomputeFailures("Contract import", result)
    } catch (err) {
      totalFailed += contractDocs.length
      errorMessages.push(`Contract ingest failed: ${errorText(err)}`)
    }
  }

  if (invoiceDocs.length > 0) {
    try {
      const result = await ingestExtractedInvoices(
        invoiceDocs.map((d) => ({
          invoiceNumber:
            d.classification?.invoiceNumber ??
            d.userOverrides?.invoiceNumber ??
            null,
          vendorName:
            d.classification?.vendorName ??
            d.userOverrides?.vendorName ??
            null,
          invoiceDate:
            d.classification?.documentDate ??
            d.userOverrides?.documentDate ??
            null,
          totalAmount: d.classification?.totalValue ?? null,
          sourceFilename: d.file.name,
        }))
      )
      totalCreated += result.created
      totalFailed += result.failed
      for (const r of result.results) {
        if (!r.ok) errorMessages.push(`${r.invoiceNumber}: ${r.error}`)
      }
    } catch (err) {
      totalFailed += invoiceDocs.length
      errorMessages.push(`Invoice ingest failed: ${errorText(err)}`)
    }
  }

  const caseCostingGroups = [
    { kind: "case_data", docs: caseDataDocs },
    { kind: "case_procedures", docs: caseProcedureDocs },
    { kind: "case_supplies", docs: caseSupplyDocs },
  ] as const
  for (const group of caseCostingGroups) {
    for (const d of group.docs) {
      try {
        const form = new FormData()
        form.append("kind", group.kind)
        form.append("file", d.file)
        const r = await postImportForm<CaseCostingResult>("/api/import-case-costing", form)
        totalCreated += r.created + (r.updated ?? 0)
        totalFailed += r.failed
        for (const e of r.errors) errorMessages.push(`${d.file.name}: ${e}`)
      } catch (err) {
        totalFailed++
        errorMessages.push(`${d.file.name}: ${errorText(err)}`)
      }
    }
  }

  for (const d of cogDocs) {
    try {
      const form = new FormData()
      form.append("file", d.file)
      const r = await postImportForm<{
        imported: number
        skipped: number
        errors: number
      }>("/api/import-cog", form)
      totalCreated += r.imported
      totalFailed += r.errors
    } catch (err) {
      totalFailed++
      errorMessages.push(`${d.file.name}: ${errorText(err)}`)
    }
  }

  for (const d of pricingDocs) {
    try {
      const form = new FormData()
      form.append("file", d.file)
      const pricingVendor =
        d.userOverrides?.vendorName ?? d.classification?.vendorName ?? null
      if (pricingVendor) form.append("vendorHint", pricingVendor)
      const r = await postImportForm<{
        imported: number
        failed: number
        vendorUsed: string | null
      }>("/api/import-pricing", form)
      totalCreated += r.imported
      totalFailed += r.failed
    } catch (err) {
      totalFailed++
      errorMessages.push(`${d.file.name}: ${errorText(err)}`)
    }
  }

  return {
    totalCreated,
    totalFailed,
    errorMessages,
    warningMessages,
    groupCounts: {
      contracts: contractDocs.length,
      invoices: invoiceDocs.length,
      caseData: caseDataDocs.length,
      caseProcedures: caseProcedureDocs.length,
      caseSupplies: caseSupplyDocs.length,
      cog: cogDocs.length,
      pricing: pricingDocs.length,
    },
  }
}
