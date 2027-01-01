import { expect, test } from "@playwright/test";

async function clearStartupRecovery(page: import("@playwright/test").Page) {
  const recovery = page.getByRole("dialog", { name: "Resolve local and server versions" });
  const status = page.locator(".document-updated");
  await expect.poll(async () => {
    if (await recovery.isVisible().catch(() => false)) return true;
    const value = await status.textContent().catch(() => "");
    return /Synced to D1|Saved locally|Storage unavailable|Local changes retained/.test(value ?? "");
  }).toBeTruthy();
  if (await recovery.isVisible().catch(() => false)) {
    await recovery.getByRole("button", { name: "Keep server versions" }).click();
    await expect(recovery).toBeHidden();
  }
}

test("workspace loads, command palette navigates, and settings work", async ({ page }) => {
  await page.goto("/");
  await clearStartupRecovery(page);
  await expect(page.getByText("Pentest Vault", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Command palette" })).toBeVisible();

  await page.getByRole("button", { name: "Command palette" }).click();
  const commandSearch = page.getByPlaceholder("Type a command…");
  await expect(commandSearch).toBeVisible();
  await commandSearch.fill("Open Pentest workspace");
  await page.getByRole("button", { name: "Open Pentest workspace" }).click();
  await expect(page.getByRole("heading", { name: "Canvas boards" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Canvas" })).toBeVisible();

  await page.getByRole("button", { name: "Settings" }).first().click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  await settings.getByRole("button", { name: "Light" }).click();
  await expect(page.locator(".app-shell")).toHaveClass(/theme-light/);
  await settings.getByRole("button", { name: "Close settings" }).click();
  await expect(settings).toBeHidden();
});

test("Canvas creates cards and exposes persistent zoom controls", async ({ page }) => {
  await page.goto("/");
  await clearStartupRecovery(page);
  await page.getByRole("button", { name: "Command palette" }).click();
  await page.getByPlaceholder("Type a command…").fill("Open Pentest workspace");
  await page.getByRole("button", { name: "Open Pentest workspace" }).click();
  await page.getByRole("button", { name: "Canvas" }).click();

  const boardTitle = `Browser test board ${Date.now()}`;
  await page.getByPlaceholder("New board title…").fill(boardTitle);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText("Canvas boards", { exact: true })).toBeVisible();

  await page.getByPlaceholder("New card text…").fill("Browser regression card");
  await page.getByRole("button", { name: "Add card" }).click();
  const card = page.locator("[data-canvas-node]").filter({ hasText: "Browser regression card" });
  await expect(card).toBeVisible();

  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.getByText("115%", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reset view" })).toBeVisible();
});

test("conflicting browser and D1 copies require an explicit recovery choice", async ({ page, request }) => {
  const id = `e2e-conflict-${Date.now()}`;
  const note = {
    id,
    title: "Conflict recovery.md",
    folderPath: "E2E",
    content: "Server version",
  };
  const created = await request.post("/api/notes", {
    headers: { Origin: "http://127.0.0.1:8788" },
    data: note,
  });
  expect(created.ok()).toBeTruthy();

  await page.addInitScript((localNote) => {
    localStorage.setItem("pentest-workspace.notes.v1", JSON.stringify([{
      ...localNote,
      content: "Local version",
      revision: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }]));
  }, note);
  await page.goto("/");

  const recovery = page.getByRole("dialog", { name: "Resolve local and server versions" });
  await expect(recovery).toBeVisible();
  await expect(recovery.getByText("Local version", { exact: true })).toHaveCount(0);
  await recovery.getByRole("button", { name: "Keep both copies" }).click();
  await expect(recovery).toBeHidden();
  await expect.poll(async () => {
    let cursor: string | null = null;
    do {
      const path = cursor === null ? "/api/notes" : `/api/notes?cursor=${encodeURIComponent(cursor)}`;
      const response = await request.get(path);
      if (!response.ok()) return false;
      const result = await response.json() as { notes?: { title: string }[]; nextCursor?: string | null };
      if (result.notes?.some((item) => item.title === "Recovered — Conflict recovery.md")) return true;
      cursor = result.nextCursor ?? null;
    } while (cursor !== null);
    return false;
  }).toBeTruthy();
});
