import { createPublicKey, verify } from "node:crypto";

const page = "1502064836325065";
const origin = "https://edtlenterprise.com";
export type Sale = { code: string; percent: number; quantities: Record<string, number> };
export type ChatPhotoApproval = { version: 1; id: string; digest: string; pageId: string; approvalRef: string; expiresAt: number; sale?: Sale };
const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
export function verifyChatPhotoApproval(raw: string, sig: string, publicKey: string, now: number): ChatPhotoApproval | null {
  if (Buffer.byteLength(raw) > 2048 || !/^[A-Za-z0-9_-]{86}$/.test(sig) || !/^[A-Za-z0-9_-]{59}$/.test(publicKey)) return null;
  try {
    const key = createPublicKey({key: Buffer.from(publicKey, "base64url"), format: "der", type: "spki"});
    if (key.asymmetricKeyType !== "ed25519" || !verify(null, Buffer.from("EDTL:photo-approval:v1\n" + raw), key, Buffer.from(sig, "base64url"))) return null;
    const a: unknown = JSON.parse(raw);
    if (!plain(a) || Object.keys(a).some(k => !["version","id","digest","pageId","approvalRef","expiresAt","sale"].includes(k)) ||
      a.version !== 1 || a.pageId !== page || typeof a.approvalRef !== "string" || !/^[A-Za-z0-9_:-]{12,100}$/.test(a.approvalRef) ||
      typeof a.id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(a.id) ||
      typeof a.digest !== "string" || !/^[a-f0-9]{64}$/.test(a.digest) ||
      typeof a.expiresAt !== "number" || !Number.isSafeInteger(a.expiresAt) || a.expiresAt <= now || a.expiresAt > now + 300_000) return null;
    if (a.sale !== undefined) {
      const s = a.sale;
      if (!plain(s) || Object.keys(s).length !== 3 || typeof s.code !== "string" || !/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(s.code) ||
        typeof s.percent !== "number" || !Number.isInteger(s.percent) || s.percent < 1 || s.percent > 99 || !plain(s.quantities)) return null;
      const lines = Object.entries(s.quantities);
      if (!lines.length || lines.length > 8 || lines.some(([id, count]) => !/^[a-z][a-z0-9-]{0,39}$/.test(id) ||
        typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 99)) return null;
    }
    return a as ChatPhotoApproval;
  } catch { return null; }
}
export async function verifyApprovedOffer(caption: string, sale: Sale | undefined, http: typeof fetch = fetch): Promise<boolean> {
  // Discount claims must use the verified checkout path (or the existing human dashboard review).
  const claims = Array.from(caption.matchAll(/\b(\d{1,3})\s*(?:%|percent\b)\s*off\b|\b(?:save|take|get)\s+(\d{1,3})\s*(?:%|percent\b)/gi), m => Number(m[1] ?? m[2]));
  if (!sale) return !claims.length && !/\b(?:discount|coupon|promo code|at checkout|sale|off)\b/i.test(caption);
  if (!caption.includes(sale.code) || !claims.length || claims.some(x => x !== sale.percent)) return false;
  try {
    const r = await http(origin + "/api/orders/discount-preview", {
      method: "POST", headers: {Origin: origin, "Content-Type": "application/json"}, redirect: "error",
      body: JSON.stringify({code: sale.code, quantities: sale.quantities}), signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return false;
    const data: unknown = await r.json();
    return plain(data) && data.code === sale.code && typeof data.subtotalCents === "number" &&
      Number.isSafeInteger(data.subtotalCents) && data.subtotalCents > 0 &&
      data.discountCents === Math.floor((data.subtotalCents * sale.percent + 50) / 100);
  } catch { return false; }
}
