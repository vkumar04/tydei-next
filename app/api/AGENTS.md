# app/api — route handlers

Root rules in `/AGENTS.md` apply. This file covers what is specific to route
handlers.

## When to add a route instead of a server action

Server actions and proxied requests are capped at 10MB
(`serverActions.bodySizeLimit` / `proxyClientMaxBodySize` in `next.config.ts`).
A payload that can exceed that — a parsed import, a file upload, a multi-row
submission — goes through a route handler here and is called from the client
with `postImportJson` / `postImportForm` (`lib/api/post-import.ts`), which
turns the route's `{ error }` JSON into a thrown `Error`. Do not raise the
limits.

## The proxy matcher

`proxy.ts` rejects `/api/*` requests without a session cookie, but its matcher
**excludes** these prefixes so their bodies are not buffered by the proxy:

`auth/`, `webhooks/`, `health`, `cron/`, `import-*`, `parse-file`,
`ai/extract-*`, `ai/classify-document`, `ai/document-text`

A route under an excluded prefix gets no session check from the proxy and must
authenticate itself. Every other route still has to authorize (the proxy only
checks that a cookie exists). The proxy's vendor contract-URL 404 applies to
page navigations only, never to `/api/*` (root `AGENTS.md` → vendor
divisions, "Contract URLs").

## Guard order for a writing upload/import route

Follow `import-vendor-cog/route.ts`. Inside one `try`:

1. `denyCrossOrigin(request)` — rejects a foreign `Origin`
   (`lib/api/request-guards.ts`).
2. `denyUnlessJson(request)` — JSON routes only; skip for multipart.
3. `getActiveSession(await headers())` (`lib/auth/active-session.ts`) → 401
   JSON if absent. It is also null for a deactivated user and for a user whose
   primary facility/vendor is not `active` (`tenantIsUsable`,
   `lib/auth/tenant-access.ts`), so an inactive tenant gets the same 401.
   Never call `auth.api.getSession` directly: the cookie cache would keep a
   deactivated or deleted user signed in for up to 5 minutes.
4. `denyUnlessPortalWriter(session.user.id, "facility" | "vendor")`, or
   `denyUnlessWriter(session.user.id)` when both portals may call it
   (`lib/api/import-route-auth.ts`). These check the role, that the user's
   organization links to a facility/vendor, and the write tier.
5. `rateLimit(key, max, windowMs)` (`lib/rate-limit.ts`) → 429.
6. Read the body with `readJsonWithin` / `readFormDataWithin` /
   `readTextWithin` (`lib/api/bounded-body.ts`) and an explicit byte limit;
   return `body.response` when `!body.ok` (413). Add
   `MULTIPART_OVERHEAD_BYTES` to a file-size limit for multipart.
7. Validate with zod, then call the ingestion action.

In `catch`: `unstable_rethrow(error)` first, then
`if (error instanceof MalformedBodyError) return malformedBodyResponse(error)`,
then `console.error("[/api/<route>]", error)` and a 500 with a fixed message.

Each guard returns a `NextResponse` to return early or `null` to continue.
Authenticate before reading the body — an unauthenticated caller must not be
able to drive a parse.

## Rules

- Never call `request.json()` / `.formData()` / `.text()` / `.arrayBuffer()` /
  `.blob()` directly in a route outside the proxy. Use the bounded readers.
- Do not use `requireFacility()` / `requireVendor()` in a route handler. They
  redirect on denial, and a `fetch` caller follows the redirect to the login
  page's HTML. Use the `denyUnless…` gates, which return JSON statuses.
- The ingestion action a route calls still does its own auth and tenant
  scoping; the route gates are the early check, not the only one.
- A vendor route that reads contract-scoped data needs the caller's division
  scope. `requireVendorDivisionScope()` redirects like `requireVendor()`, so
  call `callerVendorDivisionIds(session.user.id, vendorId)`
  (`lib/divisions/caller-divisions.ts`) and pass the result to the ownership
  helpers, as `ai/chat/route.ts` does for the AI tools.
- `GET` handlers that read env vars or wrap work in `try` call
  `await connection()` first so Cache Components does not prerender them.
- Error responses are `{ error: string }` JSON with a real status. Never leak
  a raw exception message from a 500.

## Tests that enforce this

- `tests/uploads/request-body-limits-scanner.test.ts` — body limits equal and
  ≤ 10MB; the large-upload routes stay outside the proxy matcher and named
  routes stay behind it; every writing route outside the proxy uses a bounded
  reader; `import-*`, `parse-file` and `ai/*` routes read the session before
  the body.
- `lib/actions/__tests__/read-only-mutation-guard-scanner.test.ts` — every
  writing route handler is gated on the write tier.
- `lib/actions/__tests__/route-handler-prerender-scanner.test.ts` — the
  `connection()` rule for `GET` handlers.
- `lib/actions/__tests__/vendor-division-scope-scanner.test.ts` — scans `app/`
  as well as `lib/`; vendor-side contract reads and raw SQL in a route must go
  through the division helpers.
- `tests/uploads/*-route.test.ts` — one file per route; add one for a new
  route (`tests/support/import-route-harness.ts`).
