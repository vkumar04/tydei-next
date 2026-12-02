"use server"

import { contactSchema, type ContactInput } from "@/lib/validators"
import { sendEmail } from "@/lib/email"
import { rateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/actions/request-ip"

const SUPPORT_INBOX = "support@tydei.com"

export interface ContactResult {
  ok: boolean
  error?: string
}

export async function submitContactForm(input: ContactInput): Promise<ContactResult> {
  const { success } = rateLimit(`contact:${await clientIp()}`, 3, 60_000)
  if (!success) {
    return {
      ok: false,
      error: "Too many messages — please wait a minute and try again.",
    }
  }

  const parsed = contactSchema.safeParse(input)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    return {
      ok: false,
      error: first ? `${first.path.join(".") || "form"}: ${first.message}` : "Invalid form submission.",
    }
  }

  const { name, email, company, message } = parsed.data

  try {
    const { contactFormEmail } = await import("@/lib/emails/render")
    const { subject, html, text } = await contactFormEmail({
      name,
      email,
      company,
      message,
    })
    await sendEmail({ to: SUPPORT_INBOX, subject, html, text })
    return { ok: true }
  } catch (err) {
    console.error("[submitContactForm]", err, { email, company })
    return {
      ok: false,
      error: "We couldn't send your message right now. Please email support@tydei.com directly.",
    }
  }
}
