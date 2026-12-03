import "server-only"
import { AsyncLocalStorage } from "node:async_hooks"

interface DeliveryState {
  failed: boolean
}

const deliveryStore = new AsyncLocalStorage<DeliveryState>()

export function recordEmailDeliveryFailure(): void {
  const state = deliveryStore.getStore()
  if (state) state.failed = true
}

export async function trackEmailDelivery<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; emailFailed: boolean }> {
  const state: DeliveryState = { failed: false }
  const result = await deliveryStore.run(state, fn)
  return { result, emailFailed: state.failed }
}

export interface AuthEmailPayload {
  from: string
  to: string
  subject: string
  html: string
  text: string
}

export interface EmailSender {
  emails: {
    send: (
      payload: AuthEmailPayload,
    ) => Promise<{ error: { message: string; name?: string } | null }>
  }
}

export async function deliverAuthEmail(
  sender: EmailSender | null,
  tag: string,
  build: () => Promise<AuthEmailPayload>,
  context: Record<string, unknown>,
): Promise<boolean> {
  if (!sender) {
    console.error(`${tag} RESEND_API_KEY missing — email not sent`, context)
    recordEmailDeliveryFailure()
    return false
  }
  try {
    const { error } = await sender.emails.send(await build())
    if (error) {
      console.error(tag, error, context)
      recordEmailDeliveryFailure()
      return false
    }
    return true
  } catch (err) {
    console.error(tag, err, context)
    recordEmailDeliveryFailure()
    return false
  }
}
