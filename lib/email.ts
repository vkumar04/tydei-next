import { Resend } from "resend"

export const resend = new Resend(process.env.RESEND_API_KEY)

export async function sendEmail({
  to,
  subject,
  html,
  text,
}: {
  to: string
  subject: string
  html: string
  text?: string
}) {
  const { data, error } = await resend.emails.send({
    from: "TYDEi <notifications@tydei.com>",
    to,
    subject,
    html,
    text,
  })
  if (error) {
    console.error("[sendEmail]", error, { subject })
    throw new EmailSendError(error.message)
  }
  return data
}

export class EmailSendError extends Error {
  constructor(detail: string) {
    super(`Email could not be sent: ${detail}`)
    this.name = "EmailSendError"
  }
}
