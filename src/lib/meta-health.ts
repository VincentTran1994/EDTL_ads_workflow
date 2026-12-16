export const metaHealthLabels = {
  healthy: "Sevenfold Page identity verified. Draft permission is checked when sending.",
  credential_invalid: "Meta rejected the Page credential. Reconnect the Sevenfold Page and check the configured credential version.",
  wrong_page: "The credential belongs to another Page. Reconnect the Sevenfold Page.",
  permissions: "Meta denied access. Check the app's Page permissions and the owner's Page access.",
  transient: "Meta could not verify the Page just now. The next check will retry.",
} as const;
export type MetaHealth = keyof typeof metaHealthLabels;

// Interpret only stable typed status/code fields. Never pass through Meta messages,
// since they can include credential or account information.
export function classifyMetaIdentity(status: number, payload: unknown, expected: string): MetaHealth {
  if (status === 429 || status >= 500 || !status) return "transient";
  const data = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const error = data.error && typeof data.error === "object" ? data.error as Record<string, unknown> : {};
  if (error.is_transient === true || [4, 17, 32, 613].includes(Number(error.code))) return "transient";
  if (status === 401 || error.code === 190 || error.code === 102) return "credential_invalid";
  if (status === 403 || error.code === 10 || (typeof error.code === "number" && error.code >= 200 && error.code <= 299)) return "permissions";
  if (status >= 200 && status < 300 && typeof data.id === "string") return data.id === expected ? "healthy" : "wrong_page";
  return "transient";
}

export async function checkMetaIdentity(page: string, version: string, token: string, requester: typeof fetch = fetch): Promise<MetaHealth> {
  if (!token.trim()) return "credential_invalid";
  try {
    const response = await requester("https://graph.facebook.com/" + version + "/me?fields=id", {
      headers: { Authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.timeout(6000),
    });
    const payload: unknown = await response.json().catch(() => null);
    return classifyMetaIdentity(response.status, payload, page);
  } catch { return "transient"; }
}
