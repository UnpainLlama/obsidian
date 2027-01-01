import { Hono } from "hono";

const app = new Hono();

app.get("/api/health", (context) =>
  context.json({
    ok: true,
    application: "obsidian-pentest-workspace",
    productMode: "single-owner",
    runtime: "cloudflare-workers",
  }),
);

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
