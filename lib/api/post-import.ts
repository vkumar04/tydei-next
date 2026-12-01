async function readError(res: Response, url: string): Promise<string> {
  const body: unknown = await res.json().catch(() => null)
  if (body && typeof body === "object" && "error" in body && typeof body.error === "string") {
    return body.error
  }
  if (res.status === 413) return "Upload is too large for this import. Split the file and try again."
  return `${url} failed (${res.status})`
}

async function send<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { method: "POST", ...init })
  if (!res.ok) throw new Error(await readError(res, url))
  return (await res.json()) as T
}

export function postImportJson<T>(url: string, payload: unknown): Promise<T> {
  return send<T>(url, {
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  })
}

export function postImportForm<T>(url: string, form: FormData): Promise<T> {
  return send<T>(url, { body: form })
}
