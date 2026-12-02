import { callerVendorDivisionIds } from "@/lib/divisions/caller-divisions"
import {
  streamText,
  convertToModelMessages,
  isStepCount,
  type UIMessage,
} from "ai"
import { z } from "zod"
import { headers } from "next/headers"
import { getActiveSession } from "@/lib/auth/active-session"
import { claudeModel } from "@/lib/ai/config"
import {
  buildVendorChatTools,
  buildFacilityChatTools,
} from "@/lib/ai/tools"
import {
  buildFacilitySystemPrompt,
  buildVendorSystemPrompt,
} from "@/lib/ai/prompts"
import { rateLimit } from "@/lib/rate-limit"
import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { recordClaudeUsage } from "@/lib/ai/record-usage"

const chatBodySchema = z.object({
  messages: z.array(
    z
      .object({
        id: z.string(),
        role: z.enum(["user", "assistant"]),
        content: z.string().optional(),
        parts: z
          .array(
            z
              .object({ type: z.string() })
              .passthrough(),
          )
          .optional(),
      })
      .passthrough()
      .refine(
        (m) => typeof m.content === "string" || Array.isArray(m.parts),
        { error: "message must have content or parts" },
      ),
  ).max(100),
  portalType: z.enum(["facility", "vendor"]),
})

export async function POST(request: Request) {
  const session = await getActiveSession(await headers())
  if (!session) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { success, retryAfterMs } = rateLimit(`ai-chat:${session.user.id}`, 20, 60_000)
  if (!success) {
    return Response.json(
      { error: "Too many requests", retryAfter: Math.ceil(retryAfterMs / 1000) },
      { status: 429 }
    )
  }

  const parsed = chatBodySchema.safeParse(await request.json())
  if (!parsed.success) {
    return Response.json({ error: "Invalid request body" }, { status: 400 })
  }
  const { messages, portalType } = parsed.data

  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(session.user.id),
    include: {
      organization: { include: { facility: true, vendor: true } },
    },
  })
  const facility = member?.organization?.facility ?? null
  const vendor = member?.organization?.vendor ?? null
  const facilityId = facility?.id ?? null
  const vendorId = vendor?.id ?? null

  if (portalType === "vendor" && !vendorId) {
    return Response.json(
      { error: "Vendor membership required for vendor portal chat" },
      { status: 403 },
    )
  }
  if (portalType === "facility" && !facilityId) {
    return Response.json(
      { error: "Facility membership required for facility portal chat" },
      { status: 403 },
    )
  }

  const chatTools =
    portalType === "vendor"
      ? buildVendorChatTools({
          vendorId: vendorId as string,
          userId: session.user.id,
          divisionIds: await callerVendorDivisionIds(session.user.id, vendorId as string),
        })
      : buildFacilityChatTools({
          facilityId: facilityId as string,
          userId: session.user.id,
        })

  const systemPrompt =
    portalType === "vendor"
      ? buildVendorSystemPrompt({
          vendorId: vendorId as string,
          vendorName: vendor?.name ?? "your organization",
        })
      : buildFacilitySystemPrompt({
          facilityId: facilityId as string,
          facilityName: facility?.name ?? "your facility",
        })

  const lastUserMessage = [...messages]
    .reverse()
    .find((m) => m.role === "user")
  let userText = ""
  if (typeof lastUserMessage?.content === "string") {
    userText = lastUserMessage.content
  } else if (Array.isArray(lastUserMessage?.parts)) {
    const firstText = lastUserMessage.parts.find(
      (p): p is { type: string; text?: unknown } =>
        typeof p === "object" && p !== null && (p as { type?: unknown }).type === "text",
    )
    if (firstText && typeof (firstText as { text?: unknown }).text === "string") {
      userText = (firstText as { text: string }).text
    }
  }
  const description = userText
    ? `AI chat — ${userText.slice(0, 60)}`
    : "AI chat question"

  const result = streamText({
    model: claudeModel,
    system: systemPrompt,
    messages: await convertToModelMessages(messages as UIMessage[]),
    tools: chatTools,
    stopWhen: isStepCount(5),
    maxOutputTokens: 4000,
    providerOptions: {
      anthropic: {
        cacheControl: { type: "ephemeral" as const },
      },
    },
    onError: (event) => {
      console.error("[ai/chat] stream error", event.error, {
        facilityId,
        vendorId,
        userId: session.user.id,
      })
    },
    onEnd: () => {
      recordClaudeUsage({
        facilityId,
        vendorId,
        userId: session.user.id,
        userName: session.user.name ?? session.user.email ?? "Unknown",
        action: "ai_chat_question",
        description,
      }).catch((err) => {
        console.error("[ai/chat] usage-record failed", err, {
          facilityId,
          vendorId,
          userId: session.user.id,
        })
      })
    },
  })

  return result.toUIMessageStreamResponse()
}
