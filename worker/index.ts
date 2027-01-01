import { Hono } from "hono";
import notes from "./notes";
import folders from "./folders";
import vault from "./vault";
import evidence from "./evidence";
import pentest from "./pentest";
import type { WorkerEnvironment } from "./types";

const app = new Hono<{ Bindings: WorkerEnvironment }>();

app.use("/api/*", async (context, next) => {
  const setSecurityHeaders = () => {
    context.header("Cache-Control", "private, no-store");
    context.header("X-Content-Type-Options", "nosniff");
    context.header("X-Frame-Options", "DENY");
    context.header("Referrer-Policy", "no-referrer");
    context.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    context.header("Cross-Origin-Resource-Policy", "same-origin");
    context.header("Content-Security-Policy", "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
  };
  setSecurityHeaders();

  const method = context.req.method.toUpperCase();
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const request = context.req.raw;
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const fetchSite = request.headers.get("Sec-Fetch-Site");
    if ((origin && origin !== url.origin) || fetchSite === "cross-site") {
      return context.json({ error: "CROSS_ORIGIN_MUTATION_BLOCKED" }, 403);
    }
    const isAttachmentUpload = method === "POST" && /^\/api\/evidence\/records\/[^/]+\/attachments$/.test(url.pathname);
    const contentType = (request.headers.get("Content-Type") ?? "").toLowerCase().split(";", 1)[0].trim();
    const validJson = contentType === "application/json";
    const validMultipart = isAttachmentUpload && contentType === "multipart/form-data";
    if (method !== "DELETE" && request.body !== null && !validJson && !validMultipart) {
      return context.json({ error: "UNSUPPORTED_MEDIA_TYPE", message: "Mutations with a body must use application/json or the evidence multipart upload endpoint." }, 415);
    }
  }

  await next();
  setSecurityHeaders();
});

app.get("/api/health", (context) =>
  context.json({
    ok: true,
    application: "obsidian-pentest-workspace",
    productMode: "single-owner",
    runtime: "cloudflare-workers",
    persistence: context.env.DB ? "d1-configured" : "d1-unconfigured",
    evidenceStorage: context.env.EVIDENCE_BUCKET ? "r2-configured" : "r2-unconfigured",
  }),
);

app.route("/api/notes", notes);
app.route("/api/vault/folders", folders);
app.route("/api/vault", vault);
app.route("/api/evidence", evidence);
app.route("/api/pentest", pentest);

app.notFound((context) => {
  if (context.req.path.startsWith("/api/")) {
    return context.json({ error: "API route not found" }, 404);
  }
  return context.json({ error: "Not found" }, 404);
});

app.onError((error, context) => {
  console.error("Unhandled Worker error", error);
  return context.json({ error: "Internal server error" }, 500);
});

export default app;
