export class AccessDeniedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AccessDeniedError"
  }
}

export function isAccessDenied(err: unknown): err is AccessDeniedError {
  return err instanceof Error && err.name === "AccessDeniedError"
}
