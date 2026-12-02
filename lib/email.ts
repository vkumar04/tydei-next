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
  return resend.emails.send({
    from: "TYDEi <notifications@tydei.com>",
    to,
    subject,
    html,
    text,
  })
}
