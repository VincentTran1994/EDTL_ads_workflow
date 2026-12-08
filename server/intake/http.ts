import { createServer } from "node:http";
import { handleIntake, MAX_BODY_BYTES, type IntakeDeps } from "./handler.ts";

// Thin Node HTTP adapter around handleIntake. Deployable to any Node host
// (Cloud Run, Cloud Functions 2nd gen, Render, Fly, a VPS...). Nothing here is deployed by this repo.
export function createIntakeServer(deps: IntakeDeps) {
  return createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      const path = (req.url ?? "/").split("?")[0];
      if (req.method === "GET" && path === "/healthz") return send(200, { ok: true });

      const declared = Number(req.headers["content-length"] ?? 0);
      if (declared > MAX_BODY_BYTES) return send(413, { error: { code: "payload_too_large", message: "Body too large" } });

      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MAX_BODY_BYTES) return send(413, { error: { code: "payload_too_large", message: "Body too large" } });
        chunks.push(c as Buffer);
      }
      const headers: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v[0] : v;

      const out = await handleIntake(
        { method: req.method ?? "GET", path, headers, body: Buffer.concat(chunks).toString("utf8") },
        deps,
      );
      send(out.status, out.body);
    } catch (e) {
      console.error("intake error", e instanceof Error ? e.message : "unknown");
      send(500, { error: { code: "internal_error", message: "Internal error" } });
    }
  });
}
