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
        if (response.headers.get("x-content-type-options") !== "nosniff" || response.headers.get("x-frame-options") !== "DENY" || response.headers.get("cache-control") !== "private, no-store") throw new Error("Worker API security headers are missing.");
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
  const shellResponse = await fetchWithTimeout(origin + "/");
  await expectStatus(shellResponse, 200, "Serve static application shell");
  const contentSecurityPolicy = shellResponse.headers.get("content-security-policy") ?? "";
  if (!contentSecurityPolicy.includes("frame-ancestors 'none'") || shellResponse.headers.get("x-content-type-options") !== "nosniff" || shellResponse.headers.get("referrer-policy") !== "no-referrer") {
    throw new Error("Static application shell is missing its CSP or security headers.");
  }

  const crossOriginMutation = await fetchWithTimeout(origin + "/api/notes", {
    method: "POST", headers: { "Content-Type": "application/json", "Origin": "https://attacker.example" },
    body: JSON.stringify({ title: "Blocked CSRF.md", folderPath: "CI", content: "must not persist" }),
  });
  await expectStatus(crossOriginMutation, 403, "Reject cross-origin mutation");
  const unsupportedMedia = await fetchWithTimeout(origin + "/api/notes", {
    method: "POST", headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ title: "Unsupported type.md", folderPath: "CI", content: "must not persist" }),
  });
  await expectStatus(unsupportedMedia, 415, "Reject mutation with unsupported content type");
  const invalidFolder = await fetchWithTimeout(origin + "/api/notes", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Invalid folder.md", folderPath: "Research/../Admin", content: "invalid path" }),
  });
  await expectStatus(invalidFolder, 400, "Reject dot-segment folder path");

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

  // Force an over-budget rebuild (2000 distinct links) and verify the old
  // indexes remain usable because a rejected rebuild must not clear them.
  const oversizedIndexId = "ci-index-limit-" + randomUUID();
  const oversizedIndexContent = Array.from({ length: 2000 }, (_, index) => `[[Missing-Target-${index}]]`).join("\n");
  const oversizedIndexCreate = await fetchWithTimeout(origin + "/api/notes", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: oversizedIndexId, title: "Index limit fixture.md", folderPath: "Research/Network", content: oversizedIndexContent }),
  });
  await expectStatus(oversizedIndexCreate, 201, "Create oversized index fixture");
  const preservedIndexSearch = await fetchWithTimeout(origin + "/api/vault/search?q=lighthouse");
  await expectStatus(preservedIndexSearch, 200, "Search indexes after rejected oversized rebuild");
  if (!(await preservedIndexSearch.json()).results.some((result) => result.id === id)) throw new Error("A rejected oversized reindex deleted the previous search index.");
  const oversizedIndexDelete = await fetchWithTimeout(origin + "/api/notes/" + oversizedIndexId, { method: "DELETE" });
  await expectStatus(oversizedIndexDelete, 200, "Remove oversized index fixture");
  console.log("Oversized index rebuild was rejected without destroying the previous index.");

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
  const restoreRevisionResponse = await fetchWithTimeout(`${origin}/api/notes/${id}/revisions/2/restore`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  });
  await expectStatus(restoreRevisionResponse, 200, "Restore previous note revision");
  const revisionRestored = (await restoreRevisionResponse.json()).note;
  if (revisionRestored.content !== initial.content || revisionRestored.revision !== 4) {
    throw new Error("Revision restore did not restore the selected content or increment the revision.");
  }

  const deleteResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`, { method: "DELETE" });
  await expectStatus(deleteResponse, 200, "Soft-delete source note");

  const targetDeleteResponse = await fetchWithTimeout(`${origin}/api/notes/${targetId}`, { method: "DELETE" });
  await expectStatus(targetDeleteResponse, 200, "Soft-delete target note");

  const afterDeleteResponse = await fetchWithTimeout(`${origin}/api/notes/${id}`);
  await expectStatus(afterDeleteResponse, 404, "Hide soft-deleted note");
  const trashListResponse = await fetchWithTimeout(`${origin}/api/notes/trash`);
  await expectStatus(trashListResponse, 200, "List deleted notes");
  if (!(await trashListResponse.json()).notes.some((note) => note.id === id)) throw new Error("Trash did not include the soft-deleted note.");

  const deleteFolder = await fetchWithTimeout(`${origin}/api/vault/folders?path=${encodeURIComponent("Research/Wireless")}`, { method: "DELETE" });
  await expectStatus(deleteFolder, 200, "Delete empty folder");
  const remainingFoldersResponse = await fetchWithTimeout(`${origin}/api/vault/folders`);
  const remainingFolders = (await remainingFoldersResponse.json()).folders.map((folder) => folder.path);
  const deleteParent = await fetchWithTimeout(`${origin}/api/vault/folders?path=${encodeURIComponent("Research")}`, { method: "DELETE" });
  await expectStatus(deleteParent, 200, "Delete empty parent folder");

  console.log("Soft-delete and empty-folder removal checks passed.");

  const trashNoteId = `ci-trash-${randomUUID()}`;
  const trashNoteCreate = await fetchWithTimeout(origin + "/api/notes", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: trashNoteId, title: "Trash restore fixture.md", folderPath: "CI / Trash", content: "first version" }),
  });
  await expectStatus(trashNoteCreate, 201, "Create Trash restore fixture");
  const trashNoteDelete = await fetchWithTimeout(origin + "/api/notes/" + trashNoteId, { method: "DELETE" });
  await expectStatus(trashNoteDelete, 200, "Move fixture into Trash");
  const trashNoteRestore = await fetchWithTimeout(origin + "/api/notes/" + trashNoteId + "/restore", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  });
  await expectStatus(trashNoteRestore, 200, "Restore note from Trash");
  const trashNoteRead = await fetchWithTimeout(origin + "/api/notes/" + trashNoteId);
  await expectStatus(trashNoteRead, 200, "Read restored Trash note");
  if ((await trashNoteRead.json()).note.content !== "first version") throw new Error("Trash restore did not preserve note content.");
  const trashCleanup = await fetchWithTimeout(origin + "/api/notes/" + trashNoteId, { method: "DELETE" });
  await expectStatus(trashCleanup, 200, "Clean up Trash fixture");

  const evidenceNoteId = `ci-evidence-note-${randomUUID()}`;
  const evidenceNote = {
    id: evidenceNoteId,
    title: "Evidence workflow smoke test.md",
    folderPath: "CI / Evidence",
    content: "# Evidence workflow\\n\\nA disposable note used to verify the pentest evidence workflow.\\n",
  };
  const evidenceNoteResponse = await fetchWithTimeout(`${origin}/api/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(evidenceNote),
  });
  await expectStatus(evidenceNoteResponse, 201, "Create evidence workflow note");

  const engagementResponse = await fetchWithTimeout(`${origin}/api/evidence/engagements`, {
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

  const findingResponse = await fetchWithTimeout(`${origin}/api/evidence/findings`, {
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

  const statusResponse = await fetchWithTimeout(`${origin}/api/evidence/findings/${finding.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "confirmed", summary: "CI validated finding summary.", impact: "A protected resource could be exposed.", remediation: "Enforce object-level authorization at the data boundary." }),
  });
  await expectStatus(statusResponse, 200, "Update finding status");
  const findingsResponse = await fetchWithTimeout(`${origin}/api/evidence/findings?noteId=${encodeURIComponent(evidenceNoteId)}`);
  await expectStatus(findingsResponse, 200, "List note findings");
  const listedFindings = (await findingsResponse.json()).findings;
  if (!listedFindings.some((item) => item.id === finding.id && item.status === "confirmed" && item.summary === "CI validated finding summary." && item.impact.length > 0 && item.remediation.length > 0)) {
    throw new Error("Finding creation/status update was not reflected in the listing.");
  }

  const evidenceRecordResponse = await fetchWithTimeout(`${origin}/api/evidence/records`, {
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
  const uploadResponse = await fetchWithTimeout(`${origin}/api/evidence/records/${evidenceRecord.id}/attachments`, {
    method: "POST",
    body: evidenceForm,
  });
  await expectStatus(uploadResponse, 201, "Upload evidence file to R2");
  const upload = (await uploadResponse.json()).attachment;
  const expectedHash = createHash("sha256").update(evidenceText).digest("hex");
  if (upload.filename !== "authorization-proof.txt" || upload.sizeBytes !== Buffer.byteLength(evidenceText) || upload.sha256 !== expectedHash) {
    throw new Error("R2 evidence metadata or SHA-256 digest did not match the uploaded file.");
  }

  const evidenceListResponse = await fetchWithTimeout(`${origin}/api/evidence/records?noteId=${encodeURIComponent(evidenceNoteId)}`);
  await expectStatus(evidenceListResponse, 200, "List note evidence");
  const evidenceList = (await evidenceListResponse.json()).records;
  const listedRecord = evidenceList.find((item) => item.id === evidenceRecord.id);
  if (!listedRecord || !listedRecord.attachments.some((item) => item.id === upload.id && item.sha256 === expectedHash)) {
    throw new Error("Evidence listing did not include its R2 attachment metadata.");
  }

  const downloadResponse = await fetchWithTimeout(`${origin}/api/evidence/attachments/${upload.id}/download`);
  await expectStatus(downloadResponse, 200, "Download R2 evidence");
  const downloadedText = await downloadResponse.text();
  if (downloadedText !== evidenceText || downloadResponse.headers.get("x-content-sha256") !== expectedHash ||
      !downloadResponse.headers.get("content-disposition")?.startsWith("attachment;") ||
      downloadResponse.headers.get("x-content-type-options") !== "nosniff") {
    throw new Error("Downloaded R2 evidence failed content or safe-header verification.");
  }

  const deleteAttachmentResponse = await fetchWithTimeout(`${origin}/api/evidence/attachments/${upload.id}`, { method: "DELETE" });
  await expectStatus(deleteAttachmentResponse, 200, "Delete R2 attachment");
  const deletedAttachmentResponse = await fetchWithTimeout(`${origin}/api/evidence/attachments/${upload.id}/download`);
  await expectStatus(deletedAttachmentResponse, 404, "Hide deleted attachment");

  const secondForm = new FormData();
  secondForm.set("file", new Blob(["record deletion fixture"], { type: "text/plain" }), "record-cleanup.log");
  const secondUploadResponse = await fetchWithTimeout(`${origin}/api/evidence/records/${evidenceRecord.id}/attachments`, {
    method: "POST",
    body: secondForm,
  });
  await expectStatus(secondUploadResponse, 201, "Upload second evidence attachment");
  const secondUpload = (await secondUploadResponse.json()).attachment;

  const deleteRecordResponse = await fetchWithTimeout(`${origin}/api/evidence/records/${evidenceRecord.id}`, { method: "DELETE" });
  await expectStatus(deleteRecordResponse, 200, "Delete evidence record and R2 objects");
  const deletedRecordDownload = await fetchWithTimeout(`${origin}/api/evidence/attachments/${secondUpload.id}/download`);
  await expectStatus(deletedRecordDownload, 404, "Hide attachment after evidence record deletion");

  const deleteEvidenceNote = await fetchWithTimeout(`${origin}/api/notes/${evidenceNoteId}`, { method: "DELETE" });
  await expectStatus(deleteEvidenceNote, 200, "Soft-delete evidence workflow note");
  console.log("Pentest evidence checks passed: engagement, finding, evidence record, R2 upload, checksum, download headers, attachment deletion and record cleanup.");

  const assetCreate = await fetchWithTimeout(origin + "/api/pentest/assets", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ engagementId: engagement.id, kind: "hostname", identifier: "app.example.test", scopeStatus: "in_scope", criticality: "high", description: '=HYPERLINK("https://evil.example")' }),
  });
  await expectStatus(assetCreate, 201, "Create scoped asset");
  const pentestAsset = (await assetCreate.json()).asset;
  const assetList = await fetchWithTimeout(origin + "/api/pentest/assets?engagementId=" + encodeURIComponent(engagement.id));
  await expectStatus(assetList, 200, "List engagement assets");
  if (!(await assetList.json()).assets.some((item) => item.id === pentestAsset.id && item.scopeStatus === "in_scope")) throw new Error("Asset inventory omitted the created asset.");
  const findingAssetPatch = await fetchWithTimeout(origin + "/api/evidence/findings/" + finding.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetIds: [pentestAsset.id] }) });
  await expectStatus(findingAssetPatch, 200, "Link finding to asset");
  const findingsWithAsset = await fetchWithTimeout(origin + "/api/evidence/findings?engagementId=" + encodeURIComponent(engagement.id));
  await expectStatus(findingsWithAsset, 200, "Read finding asset links");
  if (!(await findingsWithAsset.json()).findings.some((item) => item.id === finding.id && item.assetIds.includes(pentestAsset.id))) throw new Error("Finding-to-asset relationship was not persisted.");
  const assetPatch = await fetchWithTimeout(origin + "/api/pentest/assets/" + pentestAsset.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scopeStatus: "needs_review" }) });
  await expectStatus(assetPatch, 200, "Update asset scope");

  const secondEngagementResponse = await fetchWithTimeout(origin + "/api/evidence/engagements", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "CI Other Scope", scopeSummary: "Independent disposable fixture.", status: "active" }) });
  await expectStatus(secondEngagementResponse, 201, "Create second engagement");
  const secondEngagement = (await secondEngagementResponse.json()).engagement;
  const secondAssetResponse = await fetchWithTimeout(origin + "/api/pentest/assets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ engagementId: secondEngagement.id, kind: "hostname", identifier: "other.example.test", scopeStatus: "in_scope" }) });
  await expectStatus(secondAssetResponse, 201, "Create asset in second engagement");
  const secondAsset = (await secondAssetResponse.json()).asset;
  const mismatchedObservation = await fetchWithTimeout(origin + "/api/pentest/observations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ engagementId: engagement.id, assetId: secondAsset.id, title: "Cross-scope observation", details: "Must be rejected.", observationType: "recon" }) });
  await expectStatus(mismatchedObservation, 400, "Reject cross-engagement observation asset");

  const observationCreate = await fetchWithTimeout(origin + "/api/pentest/observations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ engagementId: engagement.id, assetId: pentestAsset.id, title: "Observed service banner", details: "Disposable CI observation.", observationType: "recon" }) });
  await expectStatus(observationCreate, 201, "Create observation");
  const pentestObservation = (await observationCreate.json()).observation;
  const observationPatch = await fetchWithTimeout(origin + "/api/pentest/observations/" + pentestObservation.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "reviewed" }) });
  await expectStatus(observationPatch, 200, "Review observation");

  const remediationCreate = await fetchWithTimeout(origin + "/api/pentest/remediation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ findingId: finding.id, title: "Apply authorization guard", ownerLabel: "CI fixture", dueDate: "2027-01-15" }) });
  await expectStatus(remediationCreate, 201, "Create remediation action");
  const remediation = (await remediationCreate.json()).action;
  const remediationPatch = await fetchWithTimeout(origin + "/api/pentest/remediation/" + remediation.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "in_progress", verificationNote: "Retest pending." }) });
  await expectStatus(remediationPatch, 200, "Update remediation action");

  const testCaseCreate = await fetchWithTimeout(origin + "/api/pentest/test-cases", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "CI access-control check", category: "api", objective: "Verify authorization boundaries.", procedure: "Exercise an isolated fixture.", expectedResult: "Unauthorized access is rejected.", safetyNotes: "Run only against the disposable CI fixture." }) });
  await expectStatus(testCaseCreate, 201, "Create reusable test case");
  const testCase = (await testCaseCreate.json()).testCase;
  const mismatchedTestRun = await fetchWithTimeout(origin + "/api/pentest/test-cases/" + testCase.id + "/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ engagementId: engagement.id, assetId: secondAsset.id, status: "passed", notes: "Must be rejected." }) });
  await expectStatus(mismatchedTestRun, 400, "Reject cross-engagement test run asset");
  const testRun = await fetchWithTimeout(origin + "/api/pentest/test-cases/" + testCase.id + "/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ engagementId: engagement.id, assetId: pentestAsset.id, status: "passed", notes: "CI smoke run." }) });
  await expectStatus(testRun, 201, "Record test-case run");
  const runHistoryResponse = await fetchWithTimeout(origin + "/api/pentest/test-case-runs?engagementId=" + encodeURIComponent(engagement.id));
  await expectStatus(runHistoryResponse, 200, "List test-case run history");
  if (!(await runHistoryResponse.json()).runs.some((item) => item.testCaseId === testCase.id && item.status === "passed")) throw new Error("Test-case run history omitted the stored run.");

  const baseCreate = await fetchWithTimeout(origin + "/api/pentest/bases", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "CI in-scope assets", resourceType: "assets", filters: { scopeStatus: "in_scope" } }) });
  await expectStatus(baseCreate, 201, "Create saved Bases view");
  const base = (await baseCreate.json()).view;
  const baseList = await fetchWithTimeout(origin + "/api/pentest/bases");
  await expectStatus(baseList, 200, "List saved Bases views");
  if (!(await baseList.json()).views.some((item) => item.id === base.id)) throw new Error("Saved Bases view was not persisted.");

  const canvasCreate = await fetchWithTimeout(origin + "/api/pentest/canvases", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "CI assessment map" }) });
  await expectStatus(canvasCreate, 201, "Create Canvas board");
  const canvas = (await canvasCreate.json()).canvas;
  const invalidCanvasReference = await fetchWithTimeout(origin + "/api/pentest/canvases/" + canvas.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Invalid reference must not replace board", nodes: [{ id: "ci-node-invalid", nodeType: "note", referenceId: "missing-note-id", content: "Missing target" }], edges: [] }) });
  await expectStatus(invalidCanvasReference, 400, "Reject missing Canvas reference");
  const invalidCanvasViewport = await fetchWithTimeout(origin + "/api/pentest/canvases/" + canvas.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Invalid viewport", viewport: { x: "not-a-number", y: 0, zoom: 1 }, nodes: [], edges: [] }) });
  await expectStatus(invalidCanvasViewport, 400, "Reject invalid Canvas viewport");
  const canvasSave = await fetchWithTimeout(origin + "/api/pentest/canvases/" + canvas.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "CI assessment map", viewport: { x: 24, y: -16, zoom: 1.25 }, nodes: [{ id: "ci-node-a", nodeType: "text", content: "Entry point", x: 10, y: 20 }, { id: "ci-node-b", nodeType: "finding", referenceId: finding.id, content: "Observed finding", x: 300, y: 20 }], edges: [{ id: "ci-edge-a", fromNode: "ci-node-a", toNode: "ci-node-b", label: "leads to" }] }) });
  await expectStatus(canvasSave, 200, "Save Canvas nodes and edges");
  const canvasRead = await fetchWithTimeout(origin + "/api/pentest/canvases/" + canvas.id);
  await expectStatus(canvasRead, 200, "Read Canvas board");
  const savedCanvas = (await canvasRead.json()).canvas;
  if (savedCanvas.nodes.length !== 2 || savedCanvas.edges.length !== 1 || savedCanvas.viewport.x !== 24 || savedCanvas.viewport.y !== -16 || savedCanvas.viewport.zoom !== 1.25) throw new Error("Canvas nodes, edges or viewport were not persisted.");

  const report = await fetchWithTimeout(origin + "/api/pentest/reports/" + engagement.id + "/markdown");
  await expectStatus(report, 200, "Generate engagement Markdown report");
  const reportText = await report.text();
  if (!reportText.includes("Scope inventory") || !reportText.includes("Findings") || !reportText.includes("app.example.test")) throw new Error("Markdown report omitted engagement content.");
  const exportJson = await fetchWithTimeout(origin + "/api/pentest/export?format=json&engagementId=" + encodeURIComponent(engagement.id));
  await expectStatus(exportJson, 200, "Export engagement JSON");
  const exported = await exportJson.json();
  if (!exported.assets.some((item) => item.id === pentestAsset.id) || !exported.findings.some((item) => item.id === finding.id)) throw new Error("Engagement JSON export omitted records.");
  const exportCsv = await fetchWithTimeout(origin + "/api/pentest/export?format=csv&engagementId=" + encodeURIComponent(engagement.id));
  await expectStatus(exportCsv, 200, "Export engagement CSV");
  const csvText = await exportCsv.text();
  if (!csvText.includes("app.example.test")) throw new Error("CSV export omitted the asset record.");
  if (!csvText.includes("'=HYPERLINK")) throw new Error("CSV export did not neutralize a formula-like value.");

  const assetDelete = await fetchWithTimeout(origin + "/api/pentest/assets/" + pentestAsset.id, { method: "DELETE" });
  await expectStatus(assetDelete, 200, "Delete inventory fixture");
  const baseDelete = await fetchWithTimeout(origin + "/api/pentest/bases/" + base.id, { method: "DELETE" });
  await expectStatus(baseDelete, 200, "Delete Bases fixture");
  console.log("Structured pentest checks passed: asset scope, observations, remediation, test cases/runs, Bases, Canvas, Markdown reports and JSON/CSV exports.");
  const vaultBackupResponse = await fetchWithTimeout(origin + "/api/vault/export");
  await expectStatus(vaultBackupResponse, 200, "Export full vault backup");
  const vaultBackup = await vaultBackupResponse.json();
  if (vaultBackup.format !== "pentest-vault-backup" || vaultBackup.schemaVersion !== 1 || vaultBackup.evidenceBinaryFilesIncluded !== false || vaultBackup.evidenceAttachmentMetadataIncluded !== true || !Array.isArray(vaultBackup.data.notes) || !Array.isArray(vaultBackup.data.attachments)) {
    throw new Error("Vault backup format or evidence-binary safety declaration was invalid.");
  }
  const restoreNow = new Date().toISOString();
  const restoreNote = { id: "ci-restore-" + randomUUID(), title: "Restored backup record.md", folder_path: "CI / Restore", content: "# Imported note\\n\\nThis record was restored from the CI backup fixture.\\n", revision: 1, created_at: restoreNow, updated_at: restoreNow, deleted_at: null };
  const pageFixtures = Array.from({ length: 23 }, (_, index) => ({
    id: "ci-page-" + String(index).padStart(2, "0") + "-" + randomUUID(),
    title: "Pagination fixture " + index + ".md", folder_path: "CI / Restore",
    content: "Pagination fixture " + index, revision: 1, created_at: restoreNow, updated_at: restoreNow, deleted_at: null,
  }));
  const trashPageFixtures = Array.from({ length: 23 }, (_, index) => ({
    id: "ci-trash-page-" + String(index).padStart(2, "0") + "-" + randomUUID(),
    title: "Trash pagination fixture " + index + ".md", folder_path: "CI / Restore",
    content: "Deleted pagination fixture " + index, revision: 1, created_at: restoreNow, updated_at: restoreNow, deleted_at: restoreNow,
  }));
  const importBackupResponse = await fetchWithTimeout(origin + "/api/vault/import", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...vaultBackup, data: { ...vaultBackup.data, notes: [...vaultBackup.data.notes, restoreNote, ...pageFixtures, ...trashPageFixtures] } }),
  });
  await expectStatus(importBackupResponse, 200, "Import additive vault backup");
  const importResult = await importBackupResponse.json();
  if (importResult.strategy !== "atomic-additive-no-overwrite" || importResult.imported.notes < 1 || importResult.indexesRebuilt !== true) throw new Error("Vault restore did not add the new note atomically and rebuild indexes.");
  const restoredNoteResponse = await fetchWithTimeout(origin + "/api/notes/" + restoreNote.id);
  await expectStatus(restoredNoteResponse, 200, "Read restored note");
  if ((await restoredNoteResponse.json()).note.title !== restoreNote.title) throw new Error("Restored note content did not match the backup.");

  const activeNoteIds = new Set();
  let activeCursor = "";
  do {
    const pageUrl = origin + "/api/notes" + (activeCursor ? "?cursor=" + encodeURIComponent(activeCursor) : "");
    const pageResponse = await fetchWithTimeout(pageUrl);
    await expectStatus(pageResponse, 200, "Read paginated active notes");
    const page = await pageResponse.json();
    page.notes.forEach((note) => activeNoteIds.add(note.id));
    activeCursor = page.nextCursor || "";
  } while (activeCursor);
  if (!pageFixtures.every((note) => activeNoteIds.has(note.id))) throw new Error("Active note pagination omitted records across pages.");

  const trashNoteIds = new Set();
  let trashCursor = "";
  do {
    const pageUrl = origin + "/api/notes/trash" + (trashCursor ? "?cursor=" + encodeURIComponent(trashCursor) : "");
    const pageResponse = await fetchWithTimeout(pageUrl);
    await expectStatus(pageResponse, 200, "Read paginated Trash");
    const page = await pageResponse.json();
    page.notes.forEach((note) => trashNoteIds.add(note.id));
    trashCursor = page.nextCursor || "";
  } while (trashCursor);
  if (!trashPageFixtures.every((note) => trashNoteIds.has(note.id))) throw new Error("Trash pagination omitted deleted records across pages.");
  const atomicNote = { id: "ci-atomic-" + randomUUID(), title: "Must roll back.md", folder_path: "CI / Atomic", content: "rollback fixture", revision: 1, created_at: restoreNow, updated_at: restoreNow, deleted_at: null };
  const brokenAttachment = { id: "ci-attachment-" + randomUUID(), evidence_id: "missing-evidence-row", original_filename: "orphan.txt", content_type: "text/plain", size_bytes: 1, sha256: "0".repeat(64), object_key: "evidence/zz/ci-orphan/orphan.txt", created_at: restoreNow, deleted_at: null };
  const atomicFailure = await fetchWithTimeout(origin + "/api/vault/import", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...vaultBackup, data: { ...vaultBackup.data, notes: [...vaultBackup.data.notes, atomicNote], attachments: [...vaultBackup.data.attachments, brokenAttachment] } }),
  });
  await expectStatus(atomicFailure, 400, "Roll back invalid atomic vault restore");
  const shouldNotExist = await fetchWithTimeout(origin + "/api/notes/" + atomicNote.id);
  await expectStatus(shouldNotExist, 404, "Verify failed restore left no partial records");
  const repeatedImport = await fetchWithTimeout(origin + "/api/vault/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...vaultBackup, data: { ...vaultBackup.data, notes: [...vaultBackup.data.notes, restoreNote] } }) });
  await expectStatus(repeatedImport, 200, "Repeat additive vault import");
  if ((await repeatedImport.json()).imported.notes !== 0) throw new Error("Repeated import overwrote or duplicated an existing note ID.");
  const deleteRestoreNote = await fetchWithTimeout(origin + "/api/notes/" + restoreNote.id, { method: "DELETE" });
  await expectStatus(deleteRestoreNote, 200, "Delete restored backup test note");
  console.log("Vault backup checks passed: complete metadata export, additive restore, duplicate-ID protection and derived-index rebuild.");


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
