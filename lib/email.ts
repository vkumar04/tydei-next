import { Resend } from "resend"

export const resend = new Resend(process.env.RESEND_API_KEY)

export interface EmailAttachment {
  filename: string
  content: Buffer | string
  contentType?: string
}

export interface EmailTag {
  name: string
  value: string
}

export interface SendEmailInput {
  to: string
  subject: string
  html: string
  text?: string
  idempotencyKey?: string
  attachments?: EmailAttachment[]
  tags?: EmailTag[]
}

export async function sendEmail({
  to,
  subject,
  html,
  text,
  idempotencyKey,
  attachments,
  tags,
}: SendEmailInput) {
  const { data, error } = await resend.emails.send(
    {
      from: "TYDEi <notifications@tydei.com>",
      to,
      subject,
      html,
      text,
      ...(attachments && attachments.length > 0 ? { attachments } : {}),
      ...(tags && tags.length > 0 ? { tags } : {}),
    },
    idempotencyKey ? { idempotencyKey } : undefined,
  )
  if (error) {
    console.error("[sendEmail]", "send failed", {
      code: error.name,
      statusCode: error.statusCode,
      kind: tags?.find((t) => t.name === "kind")?.value ?? null,
    })
    throw new EmailSendError(error.message, error.name, error.statusCode)
  }
  return data
}

export class EmailSendError extends Error {
  readonly code: string | null
  readonly statusCode: number | null

  constructor(detail: string, code: string | null = null, statusCode: number | null = null) {
    super(`Email could not be sent: ${detail}`)
    this.name = "EmailSendError"
    this.code = code
    this.statusCode = statusCode
  }
}
