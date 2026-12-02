import {
  generateStructured,
  withCacheControl,
} from "@/lib/ai/generate-structured"
import { headers } from "next/headers"
import { z } from "zod"
import { getActiveSession } from "@/lib/auth/active-session"
import { rateLimit } from "@/lib/rate-limit"
import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { recordClaudeUsage } from "@/lib/ai/record-usage"
import { denyUnlessWriter } from "@/lib/api/import-route-auth"
import { MB, MULTIPART_OVERHEAD_BYTES, readFormDataWithin } from "@/lib/api/bounded-body"

type Classification =
  | "contract"
  | "amendment"
  | "cog_data"
  | "cog_report"
  | "pricing_file"
  | "pricing_schedule"
  | "invoice"
  | "purchase_order"
  | "case_data"
  | "case_procedures"
  | "case_supplies"
  | "unknown"

const richClassificationSchema = z.object({
  type: z.enum([
    "contract",
    "amendment",
    "cog_data",
    "cog_report",
    "pricing_file",
    "pricing_schedule",
    "invoice",
    "purchase_order",
    "case_data",
    "case_procedures",
    "case_supplies",
    "unknown",
  ]),
  confidence: z.number().min(0).max(1),
  vendorName: z.string().nullable(),
  documentDate: z.string().nullable(),
  contractName: z.string().nullable(),
  invoiceNumber: z.string().nullable(),
  poNumber: z.string().nullable(),
  suggestedCategory: z.string().nullable(),
  dataPeriod: z.string().nullable(),
  year: z.number().int().nullable(),
  quarter: z.number().int().min(1).max(4).nullable(),
  month: z.number().int().min(1).max(12).nullable(),
  recordCount: z.number().nullable(),
  totalValue: z.number().nullable(),
  isDuplicate: z.boolean(),
  duplicateOf: z.string().nullable(),
})

type RichClassification = z.infer<typeof richClassificationSchema>

function emptyRich(
  type: Classification,
  confidence: number,
  overrides: Partial<RichClassification> = {}
): RichClassification {
  return {
    type,
    confidence,
    vendorName: null,
    documentDate: null,
    contractName: null,
    invoiceNumber: null,
    poNumber: null,
    suggestedCategory: null,
    dataPeriod: null,
    year: null,
    quarter: null,
    month: null,
    recordCount: null,
    totalValue: null,
    isDuplicate: false,
    duplicateOf: null,
    ...overrides,
  }
}

function extractDatePeriod(fileName: string): {
  year: number | null
  quarter: number | null
  month: number | null
  dataPeriod: string | null
} {
  const fn = fileName.toLowerCase()
  let year: number | null = null
  let quarter: number | null = null
  let month: number | null = null
  let dataPeriod: string | null = null

  const yearMatch = fn.match(/20(2[0-9]|30)/)
  if (yearMatch) year = parseInt(`20${yearMatch[1]}`)

  const quarterMatch = fn.match(/q([1-4])/i)
  if (quarterMatch) {
    quarter = parseInt(quarterMatch[1])
    dataPeriod = `Q${quarter}${year ? ` ${year}` : ""}`
  }

  const monthNames = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
  ]
  const shortMonths = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
  for (let i = 0; i < monthNames.length; i++) {
    const shortMonth = new RegExp(`(^|[^a-z])${shortMonths[i]}([^a-z]|$)`)
    if (fn.includes(monthNames[i]) || shortMonth.test(fn)) {
      month = i + 1
      dataPeriod = `${monthNames[i][0].toUpperCase()}${monthNames[i].slice(1)}${year ? ` ${year}` : ""}`
      break
    }
  }

  if (!dataPeriod && year) dataPeriod = `Year ${year}`
  return { year, quarter, month, dataPeriod }
}

function classifyByHeaders(headersRow: string[]): {
  classification: Classification
  confidence: number
} {
  const lower = headersRow.map((h) => h.toLowerCase().trim())
  const has = (...terms: string[]) => terms.every((t) => lower.some((h) => h.includes(t)))

  if (
    has("vendor") &&
    (has("purchase order") || has("po number") || has("po no")) &&
    (has("unit cost") || has("unit price"))
  ) {
    return { classification: "cog_data", confidence: 0.92 }
  }
  if (has("vendor") && has("date ordered") && has("unit cost")) {
    return { classification: "cog_data", confidence: 0.9 }
  }

  if (has("case id") && has("cpt code")) {
    return { classification: "case_procedures", confidence: 0.95 }
  }

  if (
    (has("mrn") || has("patient mrn")) &&
    has("case id") &&
    (has("surgeon") || has("date of surgery"))
  ) {
    return { classification: "case_data", confidence: 0.92 }
  }

  if (
    (has("case id") || has("mrn")) &&
    has("manufacturer") &&
    (has("unit cost") || has("used cost"))
  ) {
    return { classification: "case_supplies", confidence: 0.9 }
  }

  if (has("vendor_item_no") || has("vendor item") || has("reference") || has("catalog")) {
    if (
      has("contract_price") ||
      has("contract price") ||
      has("list_price") ||
      has("list price") ||
      has("price") ||
      has("net cost") ||
      has("unit cost") ||
      has("unit price") ||
      has("used cost")
    ) {
      return { classification: "pricing_file", confidence: 0.92 }
    }
  }
  if ((has("price") || has("cost")) && (has("uom") || has("description") || has("item"))) {
    return { classification: "pricing_file", confidence: 0.78 }
  }

  if (has("invoice") && has("line item")) {
    return { classification: "invoice", confidence: 0.88 }
  }
  if (has("invoice") && (has("amount") || has("total"))) {
    return { classification: "invoice", confidence: 0.78 }
  }

  return { classification: "unknown", confidence: 0.0 }
}

function parseCSVHeaders(text: string): string[] {
  const firstLine = text.split(/\r?\n/)[0] ?? ""
  return firstLine.split(",").map((h) => h.replace(/^["']|["']$/g, "").trim())
}

export async function POST(request: Request) {
  try {
    const session = await getActiveSession(await headers())
    if (!session) {
      return Response.json({ error: "Unauthorized" }, { status: 401 })
    }

    const denied = await denyUnlessWriter(session.user.id)
    if (denied) return denied

    const { success, retryAfterMs } = rateLimit(`ai-classify:${session.user.id}`, 30, 60_000)
    if (!success) {
      return Response.json(
        { error: "Too many requests", retryAfter: Math.ceil(retryAfterMs / 1000) },
        { status: 429 }
      )
    }

    const upload = await readFormDataWithin(request, 25 * MB + MULTIPART_OVERHEAD_BYTES)
    if (!upload.ok) return upload.response
    const formData = upload.value
    const file = formData.get("file") as File | null
    const fileName = (formData.get("fileName") as string | null) ?? file?.name ?? "unknown"

    if (!file) {
      return Response.json({ error: "No file provided" }, { status: 400 })
    }

    const MAX_BYTES = 25 * 1024 * 1024
    if (file.size > MAX_BYTES) {
      return Response.json(
        { error: "File too large. Maximum size is 25MB." },
        { status: 413 },
      )
    }

    const ext = fileName.split(".").pop()?.toLowerCase()
    const { year, quarter, month, dataPeriod } = extractDatePeriod(fileName)

    if (ext === "csv" || ext === "xlsx" || ext === "xls") {
      let heuristic: { classification: Classification; confidence: number } = {
        classification: "unknown",
        confidence: 0,
      }

      if (ext === "csv") {
        const text = await file.text()
        const headerRow = parseCSVHeaders(text)
        heuristic = classifyByHeaders(headerRow)
      } else {
        const nameLower = fileName.toLowerCase()
        if (
          nameLower.includes("price") ||
          nameLower.includes("pricing") ||
          nameLower.includes("price list") ||
          nameLower.includes("catalog")
        ) {
          heuristic = { classification: "pricing_file", confidence: 0.78 }
        } else if (nameLower.includes("invoice")) {
          heuristic = { classification: "invoice", confidence: 0.75 }
        } else if (
          nameLower.includes("cog") ||
          nameLower.includes("usage") ||
          nameLower.includes("purchase")
        ) {
          heuristic = { classification: "cog_data", confidence: 0.75 }
        }
      }

      const rich = emptyRich(heuristic.classification, heuristic.confidence, {
        year,
        quarter,
        month,
        dataPeriod,
      })

      return Response.json({
        ...rich,
        classification: heuristic.classification,
        confidence: heuristic.confidence,
      })
    }

    if (ext === "pdf") {
      const arrayBuffer = await file.arrayBuffer()
      const fileData = new Uint8Array(arrayBuffer)

      try {
        const result = await generateStructured({
          schema: richClassificationSchema,
          actionName: "classify-document",
          abortSignal: request.signal,
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: `You are classifying a healthcare procurement document.

Classify the document "type" as exactly one of:
contract, amendment, cog_data, cog_report, pricing_file, pricing_schedule, invoice, purchase_order, unknown.

Also extract — best effort, null if unknown:
- vendorName: the vendor/manufacturer name on the document
- documentDate: main document date in YYYY-MM-DD
- contractName: title of the contract (if this is a contract/amendment)
- invoiceNumber: invoice number (if invoice)
- poNumber: purchase order number (if PO)
- suggestedCategory: product category (e.g. "Ortho Spine", "Medical Supplies")
- dataPeriod: period this data covers (e.g. "Q1 2024")
- year/quarter/month: numeric period breakdown
- recordCount: number of line items/records if present
- totalValue: dollar total if present
- isDuplicate: leave false
- duplicateOf: leave null
- confidence: your classification confidence between 0 and 1

Return all fields, using null for any you cannot determine.`,
                },
                {
                  type: "file",
                  data: fileData,
                  mediaType: "application/pdf",
                  ...withCacheControl(),
                },
              ],
            },
          ],
        })

        let rich: RichClassification | undefined
        try {
          rich = result.output
        } catch {
          try {
            const cleaned = (result.text ?? "")
              .replace(/```json\n?/g, "")
              .replace(/```\n?/g, "")
              .trim()
            const parsed = JSON.parse(cleaned)
            rich = richClassificationSchema.parse(parsed)
          } catch {
            rich = undefined
          }
        }

        if (!rich) {
          const fallback = emptyRich("unknown", 0, { year, quarter, month, dataPeriod })
          return Response.json({
            ...fallback,
            classification: "unknown" as Classification,
            confidence: 0,
          })
        }

        const merged: RichClassification = {
          ...rich,
          year: rich.year ?? year,
          quarter: rich.quarter ?? quarter,
          month: rich.month ?? month,
          dataPeriod: rich.dataPeriod ?? dataPeriod,
        }

        try {
          const member = await prisma.member.findFirst({
            ...primaryMembershipOf(session.user.id),
            include: {
              organization: {
                include: { facility: true, vendor: true },
              },
            },
          })
          await recordClaudeUsage({
            facilityId: member?.organization?.facility?.id ?? null,
            vendorId: member?.organization?.vendor?.id ?? null,
            userId: session.user.id,
            userName:
              session.user.name ?? session.user.email ?? "Unknown",
            action: "contract_classification",
            description: `Classified ${fileName.slice(0, 40)} as ${merged.type}`,
          })
        } catch (err) {
          console.error("[classify-document] usage-record failed", err, {
            userId: session.user.id,
          })
        }

        return Response.json({
          ...merged,
          classification: merged.type,
          confidence: merged.confidence,
        })
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") throw err
        console.error("[classify-document] AI classification failed:", err)
        const fallback = emptyRich("unknown", 0, { year, quarter, month, dataPeriod })
        return Response.json({
          ...fallback,
          classification: "unknown" as Classification,
          confidence: 0,
        })
      }
    }

    const fallback = emptyRich("unknown", 0, { year, quarter, month, dataPeriod })
    return Response.json({
      ...fallback,
      classification: "unknown" as Classification,
      confidence: 0,
    })
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return new Response(null, { status: 499 })
    }
    console.error("Document classification error:", error)
    return Response.json({ error: "Classification failed" }, { status: 500 })
  }
}
