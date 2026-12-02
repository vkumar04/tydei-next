import { z } from "zod"

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

export function emailSchema(message = "Enter a valid email address") {
  return z.string().trim().toLowerCase().pipe(z.email(message))
}

export function optionalEmailSchema(message = "Enter a valid email address") {
  return z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.union([z.email(message), z.literal("")]))
    .optional()
}

export function emailListSchema(message = "Enter a valid email address") {
  return z.array(emailSchema(message))
}
