import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

const port = Number(process.env.SMOKE_PORT || 8787);
const origin = `http://127.0.0.1:${port}`;
const child = spawn("npx", ["wrangler", "dev", "--local", "--ip", "127.0.0.1", "--port", String(port)], {
  stdio: ["ignore", "pipe", "pipe"],
  detached: process.platform !== "win32",
  env: { ...process.env, NO_UPDATE_NOTIFIER: "1" },
});

let childOutput = "";
child.stdout.on("data", (chunk) => { childOutput += chunk.toString(); });
child.stderr.on("data", (chunk) => { childOutput += chunk.toString(); });

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const childClosed = new Promise((resolve) => child.once("close", resolve));

async function stopWorker() {
  if (!child.pid) return;

  if (process.platform === "win32") {
    child.kill("SIGTERM");
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // The process group may already have exited.
    }
  }

  await Promise.race([childClosed, sleep(1200)]);

  if (child.exitCode === null && child.signalCode === null) {
    if (process.platform === "win32") {
      child.kill("SIGKILL");
    } else {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // The process group may already have exited.
      }
    }
  }

  await Promise.race([childClosed, sleep(1500)]);
}
async function fetchWithTimeout(url, init = {}, timeoutMs = 5000) {
  return fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(timeoutMs),
  });
}

async function waitForWorker() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Wrangler exited before becoming ready.\n${childOutput}`);
    }
    try {
      const response = await fetchWithTimeout(`${origin}/api/health`, {}, 1500);
      if (response.ok) {
        const health = await response.json();
        if (health.persistence !== "d1-configured") {
          throw new Error(`Worker did not receive the D1 binding: ${JSON.stringify(health)}`);
        }
        return;
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Worker did not receive")) throw error;
    }
    await sleep(500);
  }
  throw new Error(`Worker did not become ready.\n${childOutput}`);
}

async function expectStatus(response, expected, label) {
  if (response.status !== expected) {
    const body = await response.text();
    throw new Error(`${label}: expected HTTP ${expected}, received ${response.status}: ${body}`);
  }
}

async function run() {
  await waitForWorker();
  console.log("Local Worker is ready and D1 is bound.");

  const id = `ci-smoke-${randomUUID()}`;
  const initial = {
    id,
    title: "D1 smoke test.md",
    folderPath: "CI / Smoke Tests",
    content: "# First revision\n\nCreated by the CI smoke test.\n",
  };

  const createdResponse = await fetchWithTimeout(`${origin}/api/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(initial),
  });
  await expectStatus(createdResponse, 201, "Create note");
  const created = (await createdResponse.json()).note;
  console.log("D1 create/read checks passed.");
  if (created.revision !== 1 || created.id !== id) throw new Error("Created note has unexpected revision metadata.");

  const readResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`);
  await expectStatus(readResponse, 200, "Read note");
  const read = (await readResponse.json()).note;
  if (read.content !== initial.content) throw new Error("Read note content did not match the created content.");

  const updatedResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...initial,
      content: "# Second revision\n\nUpdated by the CI smoke test.\n",
      expectedRevision: 1,
    }),
  });
  await expectStatus(updatedResponse, 200, "Update note");
  const updated = (await updatedResponse.json()).note;
  if (updated.revision !== 2) throw new Error("Updated note revision did not increment to 2.");
  console.log("D1 update and revision increment passed.");

  const staleResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...initial, expectedRevision: 1 }),
  });
  await expectStatus(staleResponse, 409, "Reject stale update");
  console.log("Optimistic concurrency conflict check passed.");

  const revisionsResponse = await fetchWithTimeout(`${origin}/api/notes/${id}/revisions`);
  await expectStatus(revisionsResponse, 200, "Read note revisions");
  const revisions = (await revisionsResponse.json()).revisions;
  if (revisions.length !== 1 || revisions[0].revision !== 1) {
    throw new Error("Expected the first revision snapshot to be present.");
  }
  console.log("Revision history check passed.");

  const deleteResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`, { method: "DELETE" });
  await expectStatus(deleteResponse, 200, "Soft-delete note");

  const afterDeleteResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`);
  await expectStatus(afterDeleteResponse, 404, "Hide soft-deleted note");
  console.log("Soft-delete check passed.");

  console.log("D1 API smoke test passed: create, read, update, conflict, revision history, and soft delete.");
}

try {
  await run();
} catch (error) {
  console.error(error);
  if (childOutput) console.error(childOutput.slice(-12000));
  process.exitCode = 1;
} finally {
  await stopWorker();
}
