export interface ChatMessagePart {
  type: "text" | "tool-call" | "tool-result" | string
  text?: string
  [key: string]: unknown
}

export interface ChatMessage {
  id: string
  role: "user" | "assistant" | "system"
  parts: ChatMessagePart[]
}

export function getMessageText(message: ChatMessage): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("")
}

export function hasToolInvocations(message: ChatMessage): boolean {
  return message.parts.some(
    (part) => part.type === "tool-call" || part.type === "tool-result",
  )
}

export function visibleMessages<T extends { role: string }>(messages: T[]): T[] {
  return messages.filter(
    (message) => message.role === "user" || message.role === "assistant",
  )
}
