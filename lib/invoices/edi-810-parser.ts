export interface Edi810LineItem {
  vendorItemNo: string | null
  description: string | null
  quantity: number
  uom: string | null
  unitPrice: number
}

export interface Edi810Invoice {
  invoiceNumber: string
  invoiceDate: string | null
  vendorName: string | null
  poNumber: string | null
  lineItems: Edi810LineItem[]
  totalAmount: number | null
  taxAmount: number
  chargeAmount: number
  allowanceAmount: number
}

export interface Edi810ParseResult {
  invoices: Edi810Invoice[]
  errors: string[]
}

function parseBigDate(raw: string | undefined): string | null {
  if (!raw || !/^\d{8}$/.test(raw)) return null
  const month = Number(raw.slice(4, 6))
  const day = Number(raw.slice(6, 8))
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
}

function roundCents(value: number): number {
  return Math.round(value * 100) / 100
}

function parseNumber(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

export function parseEdi810(content: string): Edi810ParseResult {
  const errors: string[] = []
  const invoices: Edi810Invoice[] = []

  if (!content || !content.trim()) {
    return { invoices, errors: ["File is empty."] }
  }

  let elementSep = "*"
  const trimmedContent = content.trimStart()
  if (trimmedContent.startsWith("ISA") && trimmedContent.length > 3) {
    const candidate = trimmedContent[3]
    if (candidate && candidate !== "~" && !/[A-Za-z0-9\s]/.test(candidate)) {
      elementSep = candidate
    }
  }

  const segments = content
    .split("~")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => s.split(elementSep).map((el) => el.trim()))

  if (segments.length === 0) {
    return { invoices, errors: ["No X12 segments found (expected `~`-terminated segments)."] }
  }

  const segmentIds = new Set(segments.map((s) => s[0]))
  if (!segmentIds.has("ST")) {
    errors.push(
      "No ST (transaction set header) segment found — this does not look like an X12 810 file."
    )
    return { invoices, errors }
  }

  let current: Edi810Invoice | null = null
  let currentStControl: string | null = null
  let currentSegmentCount = 0
  let sawBig = false

  const finalize = () => {
    if (!current) return
    if (!sawBig) {
      errors.push(
        `Transaction ${currentStControl ?? "(unknown)"}: missing BIG segment — skipped (no invoice number/date).`
      )
    } else if (current.lineItems.length === 0) {
      errors.push(
        `Invoice ${current.invoiceNumber}: no IT1 line items found — skipped.`
      )
    } else {
      invoices.push(current)
    }
    current = null
    currentStControl = null
    currentSegmentCount = 0
    sawBig = false
  }

  for (const seg of segments) {
    const id = seg[0]
    if (current) currentSegmentCount++

    switch (id) {
      case "ISA":
      case "GS":
      case "GE":
      case "IEA":
        break

      case "ST": {
        if (current) {
          errors.push(
            `Transaction ${currentStControl ?? "(unknown)"}: missing SE before next ST — closing implicitly.`
          )
          finalize()
        }
        if (seg[1] !== "810") {
          errors.push(
            `Skipping ST*${seg[1] ?? ""} transaction — only 810 (Invoice) is supported.`
          )
          break
        }
        current = {
          invoiceNumber: "",
          invoiceDate: null,
          vendorName: null,
          poNumber: null,
          lineItems: [],
          totalAmount: null,
          taxAmount: 0,
          chargeAmount: 0,
          allowanceAmount: 0,
        }
        currentStControl = seg[2] ?? null
        currentSegmentCount = 1
        sawBig = false
        break
      }

      case "BIG": {
        if (!current) break
        current.invoiceDate = parseBigDate(seg[1])
        const invoiceNumber = seg[2]?.trim()
        if (!invoiceNumber) {
          errors.push(
            `Transaction ${currentStControl ?? "(unknown)"}: BIG segment has no invoice number (BIG02).`
          )
        } else {
          current.invoiceNumber = invoiceNumber
          sawBig = true
        }
        if (seg[1] && current.invoiceDate === null) {
          errors.push(
            `Invoice ${invoiceNumber ?? "(unknown)"}: unparseable BIG date "${seg[1]}" (expected CCYYMMDD).`
          )
        }
        current.poNumber = seg[4]?.trim() || null
        break
      }

      case "N1": {
        if (!current) break
        if (seg[1] === "VN" && seg[2]) {
          current.vendorName = seg[2]
        }
        break
      }

      case "IT1": {
        if (!current) break
        const quantity = parseNumber(seg[2])
        const unitPrice = parseNumber(seg[4])
        if (quantity === null || unitPrice === null) {
          errors.push(
            `Invoice ${current.invoiceNumber || currentStControl || "(unknown)"}: IT1 line "${seg.slice(0, 6).join("*")}" has a non-numeric quantity or unit price — line skipped.`
          )
          break
        }
        let vendorItemNo: string | null = null
        for (let i = 6; i + 1 < seg.length; i += 2) {
          const qualifier = seg[i]
          const value = seg[i + 1]
          if ((qualifier === "VN" || qualifier === "VP") && value) {
            vendorItemNo = value
            break
          }
        }
        if (quantity === 0) {
          errors.push(
            `Invoice ${current.invoiceNumber || currentStControl || "(unknown)"}: IT1 line "${seg.slice(0, 6).join("*")}" has a zero quantity — line skipped.`
          )
          break
        }
        current.lineItems.push({
          vendorItemNo,
          description: null,
          quantity,
          uom: seg[3]?.trim().toUpperCase() || null,
          unitPrice,
        })
        break
      }

      case "PID": {
        if (!current || current.lineItems.length === 0) break
        const description = seg[5]?.trim()
        if (description) {
          const last = current.lineItems[current.lineItems.length - 1]
          if (last.description === null) last.description = description
        }
        break
      }

      case "TXI": {
        if (!current) break
        const amount = parseNumber(seg[2])
        if (amount === null) {
          if (seg[2] !== undefined && seg[2].trim() !== "") {
            errors.push(
              `Invoice ${current.invoiceNumber || "(unknown)"}: unparseable TXI tax amount "${seg[2]}".`
            )
          }
          break
        }
        current.taxAmount = roundCents(current.taxAmount + amount)
        break
      }

      case "SAC": {
        if (!current) break
        const indicator = seg[1]?.trim().toUpperCase()
        const cents = parseNumber(seg[5])
        if (cents === null) {
          if (seg[5] !== undefined && seg[5].trim() !== "") {
            errors.push(
              `Invoice ${current.invoiceNumber || "(unknown)"}: unparseable SAC amount "${seg[5]}".`
            )
          }
          break
        }
        const amount = Math.abs(Math.round(cents)) / 100
        if (indicator === "C") current.chargeAmount = roundCents(current.chargeAmount + amount)
        else if (indicator === "A") current.allowanceAmount = roundCents(current.allowanceAmount + amount)
        else if (indicator !== "N") {
          errors.push(
            `Invoice ${current.invoiceNumber || "(unknown)"}: SAC segment with unknown indicator "${seg[1] ?? ""}" ignored.`
          )
        }
        break
      }

      case "TDS": {
        if (!current) break
        const cents = parseNumber(seg[1])
        if (cents === null) {
          errors.push(
            `Invoice ${current.invoiceNumber || "(unknown)"}: unparseable TDS amount "${seg[1] ?? ""}".`
          )
        } else {
          current.totalAmount = Math.round(cents) / 100
        }
        break
      }

      case "SE": {
        if (!current) {
          errors.push("SE segment found outside a transaction — ignored.")
          break
        }
        const declared = parseNumber(seg[1])
        if (declared !== null && declared !== currentSegmentCount) {
          errors.push(
            `Invoice ${current.invoiceNumber || currentStControl || "(unknown)"}: SE declares ${declared} segments but ${currentSegmentCount} were read (continuing anyway).`
          )
        }
        if (currentStControl && seg[2] && seg[2] !== currentStControl) {
          errors.push(
            `Invoice ${current.invoiceNumber || "(unknown)"}: SE control number ${seg[2]} does not match ST control number ${currentStControl} (continuing anyway).`
          )
        }
        finalize()
        break
      }

      default:
        break
    }
  }

  if (current) {
    errors.push(
      `Transaction ${currentStControl ?? "(unknown)"}: file ended before SE — closing implicitly.`
    )
    finalize()
  }

  if (invoices.length === 0 && errors.length === 0) {
    errors.push("No 810 invoice transactions found in file.")
  }

  return { invoices, errors }
}

export interface Edi810Totals {
  lineTotal: number
  computedTotal: number
  statedTotal: number | null
  difference: number | null
}

export function edi810Totals(invoice: Edi810Invoice): Edi810Totals {
  const lineTotal = roundCents(
    invoice.lineItems.reduce((sum, li) => sum + li.quantity * li.unitPrice, 0),
  )
  const computedTotal = roundCents(
    lineTotal + invoice.taxAmount + invoice.chargeAmount - invoice.allowanceAmount,
  )
  const difference =
    invoice.totalAmount === null
      ? null
      : Math.round((invoice.totalAmount - computedTotal) * 100) / 100
  return {
    lineTotal,
    computedTotal,
    statedTotal: invoice.totalAmount,
    difference: difference !== null && Math.abs(difference) > 0.01 ? difference : null,
  }
}

export function edi810LineQuantity(quantity: number): number {
  const rounded = Math.round(quantity)
  if (rounded !== 0) return rounded
  return quantity < 0 ? -1 : 1
}

export function edi810SignedLine(line: Edi810LineItem): { quantity: number; unitPrice: number } {
  const quantity = edi810LineQuantity(line.quantity)
  return {
    quantity: line.unitPrice < 0 ? -quantity : quantity,
    unitPrice: Math.abs(line.unitPrice),
  }
}
