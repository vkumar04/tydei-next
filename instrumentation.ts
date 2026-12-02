export async function onRequestError(
  error: unknown,
  request: {
    path: string
    method: string
    headers: Record<string, string | undefined>
  },
  context: {
    routerKind: string
    routePath: string
    routeType: string
  },
): Promise<void> {
  const { reportServerError } = await import("@/lib/errors/report")
  reportServerError("onRequestError", error, {
    path: request.path,
    method: request.method,
    routerKind: context.routerKind,
    routePath: context.routePath,
    routeType: context.routeType,
  })
}
