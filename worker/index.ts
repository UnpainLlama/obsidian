import { Hono } from "hono";
import notes from "./notes";
import folders from "./folders";
import vault from "./vault";
import type { WorkerEnvironment } from "./types";

const app = new Hono<{ Bindings: WorkerEnvironment }>();

app.get("/api/health", (context) =>
  context.json({
    ok: true,
    application: "obsidian-pentest-workspace",
    productMode: "single-owner",
    runtime: "cloudflare-workers",
    persistence: context.env.DB ? "d1-configured" : "d1-unconfigured",
  }),
);

app.route("/api/notes", notes);
app.route("/api/vault/folders", folders);
app.route("/api/vault", vault);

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
