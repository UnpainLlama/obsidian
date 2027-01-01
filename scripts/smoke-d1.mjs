import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";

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
        if (health.evidenceStorage !== "r2-configured") {
          throw new Error(`Worker did not receive the R2 binding: ${JSON.stringify(health)}`);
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
  const deleteParent = await fetchWithTimeout(`${origin}/api/vault/folders?path=${encodeURIComponent("Research")}`, { method: "DELETE" });
  await expectStatus(deleteParent, 200, "Delete empty parent folder");

  console.log("Soft-delete and empty-folder removal checks passed.");

  const evidenceNoteId = \`ci-evidence-note-\${randomUUID()}\`;
  const evidenceNote = {
    id: evidenceNoteId,
    title: "Evidence workflow smoke test.md",
    folderPath: "CI / Evidence",
    content: "# Evidence workflow\\n\\nA disposable note used to verify the pentest evidence workflow.\\n",
  };
  const evidenceNoteResponse = await fetchWithTimeout(\`\${origin}/api/notes\`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(evidenceNote),
  });
  await expectStatus(evidenceNoteResponse, 201, "Create evidence workflow note");

  const engagementResponse = await fetchWithTimeout(\`\${origin}/api/evidence/engagements\`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "CI Internal Lab Assessment",
      scopeSummary: "Disposable CI-only systems; no external targets.",
      status: "active",
    }),
  });
  await expectStatus(engagementResponse, 201, "Create engagement");
  const engagement = (await engagementResponse.json()).engagement;

  const findingResponse = await fetchWithTimeout(\`\${origin}/api/evidence/findings\`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      engagementId: engagement.id,
      noteId: evidenceNoteId,
      title: "Missing authorization check",
      severity: "high",
      target: "ci://example/resource",
      summary: "A test-only finding created to exercise the evidence workflow.",
    }),
  });
  await expectStatus(findingResponse, 201, "Create finding");
  const finding = (await findingResponse.json()).finding;

  const statusResponse = await fetchWithTimeout(\`\${origin}/api/evidence/findings/\${finding.id}\`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "confirmed" }),
  });
  await expectStatus(statusResponse, 200, "Update finding status");
  const findingsResponse = await fetchWithTimeout(\`\${origin}/api/evidence/findings?noteId=\${encodeURIComponent(evidenceNoteId)}\`);
  await expectStatus(findingsResponse, 200, "List note findings");
  const listedFindings = (await findingsResponse.json()).findings;
  if (!listedFindings.some((item) => item.id === finding.id && item.status === "confirmed")) {
    throw new Error("Finding creation/status update was not reflected in the listing.");
  }

  const evidenceRecordResponse = await fetchWithTimeout(\`\${origin}/api/evidence/records\`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      findingId: finding.id,
      noteId: evidenceNoteId,
      title: "Authorization response capture",
      description: "Text fixture used to validate R2 upload, checksum, retrieval and deletion.",
      evidenceType: "request-response",
    }),
  });
  await expectStatus(evidenceRecordResponse, 201, "Create evidence record");
  const evidenceRecord = (await evidenceRecordResponse.json()).record;

  const evidenceText = "HTTP/1.1 403 Forbidden\\nX-CI-Evidence: verified\\n";
  const evidenceForm = new FormData();
  evidenceForm.set("file", new Blob([evidenceText], { type: "text/plain" }), "authorization-proof.txt");
  const uploadResponse = await fetchWithTimeout(\`\${origin}/api/evidence/records/\${evidenceRecord.id}/attachments\`, {
    method: "POST",
    body: evidenceForm,
  });
  await expectStatus(uploadResponse, 201, "Upload evidence file to R2");
  const upload = (await uploadResponse.json()).attachment;
  const expectedHash = createHash("sha256").update(evidenceText).digest("hex");
  if (upload.filename !== "authorization-proof.txt" || upload.sizeBytes !== Buffer.byteLength(evidenceText) || upload.sha256 !== expectedHash) {
    throw new Error("R2 evidence metadata or SHA-256 digest did not match the uploaded file.");
  }

  const evidenceListResponse = await fetchWithTimeout(\`\${origin}/api/evidence/records?noteId=\${encodeURIComponent(evidenceNoteId)}\`);
  await expectStatus(evidenceListResponse, 200, "List note evidence");
  const evidenceList = (await evidenceListResponse.json()).records;
  const listedRecord = evidenceList.find((item) => item.id === evidenceRecord.id);
  if (!listedRecord || !listedRecord.attachments.some((item) => item.id === upload.id && item.sha256 === expectedHash)) {
    throw new Error("Evidence listing did not include its R2 attachment metadata.");
  }

  const downloadResponse = await fetchWithTimeout(\`\${origin}/api/evidence/attachments/\${upload.id}/download\`);
  await expectStatus(downloadResponse, 200, "Download R2 evidence");
  const downloadedText = await downloadResponse.text();
  if (downloadedText !== evidenceText || downloadResponse.headers.get("x-content-sha256") !== expectedHash ||
      !downloadResponse.headers.get("content-disposition")?.startsWith("attachment;") ||
      downloadResponse.headers.get("x-content-type-options") !== "nosniff") {
    throw new Error("Downloaded R2 evidence failed content or safe-header verification.");
  }

  const deleteAttachmentResponse = await fetchWithTimeout(\`\${origin}/api/evidence/attachments/\${upload.id}\`, { method: "DELETE" });
  await expectStatus(deleteAttachmentResponse, 200, "Delete R2 attachment");
  const deletedAttachmentResponse = await fetchWithTimeout(\`\${origin}/api/evidence/attachments/\${upload.id}/download\`);
  await expectStatus(deletedAttachmentResponse, 404, "Hide deleted attachment");

  const secondForm = new FormData();
  secondForm.set("file", new Blob(["record deletion fixture"], { type: "text/plain" }), "record-cleanup.log");
  const secondUploadResponse = await fetchWithTimeout(\`\${origin}/api/evidence/records/\${evidenceRecord.id}/attachments\`, {
    method: "POST",
    body: secondForm,
  });
  await expectStatus(secondUploadResponse, 201, "Upload second evidence attachment");
  const secondUpload = (await secondUploadResponse.json()).attachment;

  const deleteRecordResponse = await fetchWithTimeout(\`\${origin}/api/evidence/records/\${evidenceRecord.id}\`, { method: "DELETE" });
  await expectStatus(deleteRecordResponse, 200, "Delete evidence record and R2 objects");
  const deletedRecordDownload = await fetchWithTimeout(\`\${origin}/api/evidence/attachments/\${secondUpload.id}/download\`);
  await expectStatus(deletedRecordDownload, 404, "Hide attachment after evidence record deletion");

  const deleteEvidenceNote = await fetchWithTimeout(\`\${origin}/api/notes/\${evidenceNoteId}\`, { method: "DELETE" });
  await expectStatus(deleteEvidenceNote, 200, "Soft-delete evidence workflow note");
  console.log("Pentest evidence checks passed: engagement, finding, evidence record, R2 upload, checksum, download headers, attachment deletion and record cleanup.");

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
