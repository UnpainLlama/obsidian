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
  const targetId = `ci-target-${randomUUID()}`;
  const folderResponse = await fetchWithTimeout(`${origin}/api/vault/folders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: "Research/Network" }),
  });
  await expectStatus(folderResponse, 201, "Create nested folders");
  const folders = await fetchWithTimeout(`${origin}/api/vault/folders`);
  await expectStatus(folders, 200, "List folders");
  const folderPaths = (await folders.json()).folders.map((folder) => folder.path);
  if (!folderPaths.includes("Research") || !folderPaths.includes("Research/Network")) {
    throw new Error("Nested folder creation did not persist each path segment.");
  }

  const targetNote = {
    id: targetId,
    title: "Vault link target.md",
    folderPath: "Research/Network",
    content: "# Vault target\n\nAn endpoint for internal links.\n",
  };
  const targetCreate = await fetchWithTimeout(`${origin}/api/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(targetNote),
  });
  await expectStatus(targetCreate, 201, "Create link target note");

  const initial = {
    id,
    title: "D1 smoke test.md",
    folderPath: "Research/Network",
    content: "# First revision\n\nCreated by CI with lighthouse and encrypted routing.\n\n#Recon #Network\n\nSee [[Vault link target]].\n",
  };

  const createdResponse = await fetchWithTimeout(`${origin}/api/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(initial),
  });
  await expectStatus(createdResponse, 201, "Create source note");
  const created = (await createdResponse.json()).note;
  console.log("D1 create/read checks passed.");
  if (created.revision !== 1 || created.id !== id) throw new Error("Created note has unexpected revision metadata.");

  const readResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`);
  await expectStatus(readResponse, 200, "Read note");
  const read = (await readResponse.json()).note;
  if (read.content !== initial.content) throw new Error("Read note content did not match the created content.");

  const searchResponse = await fetchWithTimeout(`${origin}/api/vault/search?q=lighthouse`);
  await expectStatus(searchResponse, 200, "Search indexed content");
  const searchResults = (await searchResponse.json()).results;
  if (!searchResults.some((result) => result.id === id)) throw new Error("Full-text search did not find the source note.");

  const tagResponse = await fetchWithTimeout(`${origin}/api/vault/tags`);
  await expectStatus(tagResponse, 200, "List indexed tags");
  const tags = (await tagResponse.json()).tags;
  if (!tags.some((tag) => tag.tag === "recon") || !tags.some((tag) => tag.tag === "network")) {
    throw new Error("Markdown tags were not indexed.");
  }

  const linkResponse = await fetchWithTimeout(`${origin}/api/vault/notes/${id}/links`);
  await expectStatus(linkResponse, 200, "Read note links");
  const links = await linkResponse.json();
  if (!links.outgoing.some((link) => link.id === targetId)) throw new Error("Wiki link was not resolved to its target note.");
  const targetLinksResponse = await fetchWithTimeout(`${origin}/api/vault/notes/${targetId}/links`);
  await expectStatus(targetLinksResponse, 200, "Read target backlinks");
  const targetLinks = await targetLinksResponse.json();
  if (!targetLinks.backlinks.some((link) => link.id === id)) throw new Error("Backlink index did not point to the source note.");

  const graphResponse = await fetchWithTimeout(`${origin}/api/vault/graph`);
  await expectStatus(graphResponse, 200, "Read vault graph");
  const graph = await graphResponse.json();
  if (!graph.nodes.some((node) => node.id === id) || !graph.edges.some((edge) => edge.source === id && edge.target === targetId)) {
    throw new Error("Graph API did not include the note relationship.");
  }
  console.log("FTS search, tag index, backlinks and graph checks passed.");

  const moveResponse = await fetchWithTimeout(`${origin}/api/vault/folders`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: "Research/Network", newPath: "Research/Wireless" }),
  });
  await expectStatus(moveResponse, 200, "Rename folder and move notes");
  const movedResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`);
  await expectStatus(movedResponse, 200, "Read note after folder move");
  const movedNote = (await movedResponse.json()).note;
  if (movedNote.folderPath !== "Research/Wireless" || movedNote.revision !== 2) {
    throw new Error("Folder move did not update note path and revision.");
  }
  console.log("Nested folder move and note revision checks passed.");

  const updatedResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...initial,
      folderPath: "Research/Wireless",
      content: "# Second revision\n\nUpdated by the CI smoke test.\n",
      expectedRevision: 2,
    }),
  });
  await expectStatus(updatedResponse, 200, "Update note");
  const updated = (await updatedResponse.json()).note;
  if (updated.revision !== 3) throw new Error("Updated note revision did not increment to 3.");
  console.log("D1 update and revision increment passed.");

  const staleResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...initial, expectedRevision: 2 }),
  });
  await expectStatus(staleResponse, 409, "Reject stale update");
  console.log("Optimistic concurrency conflict check passed.");

  const revisionsResponse = await fetchWithTimeout(`${origin}/api/notes/${id}/revisions`);
  await expectStatus(revisionsResponse, 200, "Read note revisions");
  const revisions = (await revisionsResponse.json()).revisions;
  if (revisions.length !== 2 || revisions[0].revision !== 2 || revisions[1].revision !== 1) {
    throw new Error("Expected the first revision snapshot to be present.");
  }
  console.log("Revision history check passed.");

  const deleteResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`, { method: "DELETE" });
  await expectStatus(deleteResponse, 200, "Soft-delete source note");

  const targetDeleteResponse = await fetchWithTimeout(`${origin}/api/notes/${targetId}`, { method: "DELETE" });
  await expectStatus(targetDeleteResponse, 200, "Soft-delete target note");

  const afterDeleteResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`);
  await expectStatus(afterDeleteResponse, 404, "Hide soft-deleted note");

  const deleteFolder = await fetchWithTimeout(`${origin}/api/vault/folders?path=${encodeURIComponent("Research/Wireless")}`, { method: "DELETE" });
  await expectStatus(deleteFolder, 200, "Delete empty folder");
  const remainingFoldersResponse = await fetchWithTimeout(`${origin}/api/vault/folders`);
  const remainingFolders = (await remainingFoldersResponse.json()).folders.map((folder) => folder.path);
  console.log("Remaining folder paths after child deletion:", JSON.stringify(remainingFolders.filter((path) => path.startsWith("Research"))));
  const deleteParent = await fetchWithTimeout(`${origin}/api/vault/folders?path=${encodeURIComponent("Research")}`, { method: "DELETE" });
  await expectStatus(deleteParent, 200, "Delete empty parent folder");

  console.log("Soft-delete and empty-folder removal checks passed.");
  console.log("D1 vault smoke test passed: notes, folders, FTS, tags, backlinks, graph, revisions and soft delete.");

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
