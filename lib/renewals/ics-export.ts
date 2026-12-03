import { appUrl } from "@/lib/site-url"

export interface RenewalEvent {
  contractId: string
  contractName: string
  vendorName: string
  expirationDate: string | Date
  daysRemaining: number
}

const CRLF = "\r\n"
const PRODID = "-//Tydei//Tydei Renewals//EN"
const BASE_URL = appUrl

export type RenewalPortal = "facility" | "vendor"

export function renewalContractUrl(
  contractId: string,
  portal: RenewalPortal = "facility",
): string {
  const base = portal === "vendor" ? "/vendor/contracts" : "/dashboard/contracts"
  return `${BASE_URL}${base}/${encodeURIComponent(contractId)}`
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n")
}

function formatDate(input: string | Date): string {
  const d = input instanceof Date ? input : new Date(input)
  const yyyy = d.getUTCFullYear().toString().padStart(4, "0")
  const mm = (d.getUTCMonth() + 1).toString().padStart(2, "0")
  const dd = d.getUTCDate().toString().padStart(2, "0")
  return `${yyyy}${mm}${dd}`
}

function formatDateTimeUtc(d: Date): string {
  const yyyy = d.getUTCFullYear().toString().padStart(4, "0")
  const mm = (d.getUTCMonth() + 1).toString().padStart(2, "0")
  const dd = d.getUTCDate().toString().padStart(2, "0")
  const hh = d.getUTCHours().toString().padStart(2, "0")
  const mi = d.getUTCMinutes().toString().padStart(2, "0")
  const ss = d.getUTCSeconds().toString().padStart(2, "0")
  return `${yyyy}${mm}${dd}T${hh}${mi}${ss}Z`
}

function foldLine(line: string): string {
  const encoder = new TextEncoder()
  const bytes = encoder.encode(line)
  if (bytes.length <= 75) return line

  const decoder = new TextDecoder()
  const out: string[] = []
  let i = 0
  let first = true
  while (i < bytes.length) {
    const max = first ? 75 : 74
    let end = Math.min(i + max, bytes.length)
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) {
      end -= 1
    }
    const chunk = decoder.decode(bytes.slice(i, end))
    out.push(first ? chunk : ` ${chunk}`)
    first = false
    i = end
  }
  return out.join(CRLF)
}

function buildEvent(
  event: RenewalEvent,
  stamp: string,
  portal: RenewalPortal,
): string[] {
  const uid = `renewal-${event.contractId}@tydei.app`
  const dtstart = formatDate(event.expirationDate)
  const summary = escapeText(
    `Contract renewal: ${event.contractName} (${event.vendorName})`,
  )
  const description = escapeText(
    [
      `${event.daysRemaining} day${event.daysRemaining === 1 ? "" : "s"} remaining until expiration.`,
      `Vendor: ${event.vendorName}`,
      `Contract: ${renewalContractUrl(event.contractId, portal)}`,
    ].join("\n"),
  )
  const url = renewalContractUrl(event.contractId, portal)

  return [
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${dtstart}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    `URL:${url}`,
    "STATUS:CONFIRMED",
    "TRANSP:TRANSPARENT",
    "END:VEVENT",
  ].map(foldLine)
}

export function generateRenewalsICS(
  renewals: RenewalEvent[],
  portal: RenewalPortal = "facility",
): string {
  const stamp = formatDateTimeUtc(new Date())
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Tydei Contract Renewals",
    "X-WR-CALDESC:Upcoming contract renewals tracked in Tydei",
  ].map(foldLine)

  for (const event of renewals) {
    lines.push(...buildEvent(event, stamp, portal))
  }

  lines.push(foldLine("END:VCALENDAR"))
  return lines.join(CRLF) + CRLF
}
