import { createPublicKey, verify } from "node:crypto";
export const pageId = "1502064836325065";
export const approvalDomain = "EDTL:meta-draft-approval:v1\n";
export const publicApprovalDomain = "EDTL:meta-public-approval:v1\n";
type Kind = "photo" | "reel";
type Approval = { version: 1; kind: Kind; id: string; digest: string; pageId: string; nonce: string; expiresAt: number };
export function verifyDraftApproval(raw: string, signature: string, publicKey: string, kind: Kind, now: number, intent: "draft" | "public" = "draft"): Approval | null {
  if (Buffer.byteLength(raw) > 2048 || !/^[A-Za-z0-9_-]{86}$/.test(signature) || !/^[A-Za-z0-9_-]{59}$/.test(publicKey)) return null;
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, "base64url"), format: "der", type: "spki" });
    if (key.asymmetricKeyType !== "ed25519" || !verify(null, Buffer.from((intent === "public" ? publicApprovalDomain : approvalDomain) + raw), key, Buffer.from(signature, "base64url"))) return null;
    const a = JSON.parse(raw);
    if (!a || Object.keys(a).length !== 7 || a.version !== 1 || a.kind !== kind || a.pageId !== pageId ||
      typeof a.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(a.id) ||
      typeof a.digest !== "string" || !/^[a-f0-9]{64}$/.test(a.digest) ||
      typeof a.nonce !== "string" || !/^[a-f0-9]{32}$/.test(a.nonce) ||
      !Number.isSafeInteger(a.expiresAt) || a.expiresAt <= now || a.expiresAt > now + 5 * 60_000) return null;
    return a as Approval;
  } catch { return null; }
}
