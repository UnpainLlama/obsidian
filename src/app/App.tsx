import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { MarkdownView } from "./MarkdownView";
import { PentestWorkspace } from "./PentestWorkspace";
import { createEngagement, createEvidenceRecord, createFinding, createFolder as createRemoteFolder, createNote as createRemoteNote, listTrashNotes, restoreTrashNote, deleteEvidenceAttachment, deleteEvidenceRecord, deleteFolder as deleteRemoteFolder, deleteNote as deleteRemoteNote, evidenceDownloadUrl, getNoteLinks, getVaultGraph, listEvidenceRecords, listFindings, listFolders, listNotes, listTags, listEngagements, NotesApiError, renameFolder as renameRemoteFolder, reindexVault, searchVault, updateFinding, updateNote as updateRemoteNote, uploadEvidenceAttachment, type EvidenceRecord, type NoteLinks, type PentestEngagement, type PentestFinding, type SearchResult, type VaultGraph, type VaultTag } from "./notes-api";
import { initialBookmarks, starterNotes, type NoteDocument } from "./starter-notes";
import "./App.css";

type SidebarTab = "files" | "search" | "bookmarks" | "graph" | "tags" | "pentest" | "trash";
type RightTab = "outline" | "backlinks" | "properties" | "evidence";
type ThemeMode = "dark" | "light";
type StorageMode = "connecting" | "d1" | "local" | "unavailable";
type SaveStatus = "connecting" | "saved" | "saving" | "local" | "conflict" | "error" | "unavailable";
type SyncSnapshot = { revision: number; signature: string };
type FolderNode = { name: string; path: string; notes: NoteDocument[]; children: FolderNode[] };
type ContextMenuState = { x: number; y: number; noteId?: string; folderPath?: string } | null;

const MarkdownEditor = lazy(() => import("./MarkdownEditor").then((module) => ({ default: module.MarkdownEditor })));

const NOTES_KEY = "pentest-workspace.notes.v1";
const PREFS_KEY = "pentest-workspace.prefs.v1";
const accentChoices = [
  { name: "Slate", value: "#8b9bb9" },
  { name: "Violet", value: "#a78bfa" },
  { name: "Teal", value: "#62b6a5" },
  { name: "Amber", value: "#d5a45b" },
  { name: "Rose", value: "#d88e9d" },
];

function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function buildFolderTree(notes: NoteDocument[], folderPaths: string[] = []): FolderNode[] {
  const root: FolderNode = { name: "", path: "", notes: [], children: [] };
  const ensurePath = (folderPath: string) => {
    const parts = folderPath.split("/").map((part) => part.trim()).filter(Boolean);
    let cursor = root;
    let currentPath = "";
    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      let child = cursor.children.find((item) => item.name === part);
      if (!child) {
        child = { name: part, path: currentPath, notes: [], children: [] };
        cursor.children.push(child);
      }
      cursor = child;
    }
    return cursor;
  };
  for (const path of folderPaths) ensurePath(path);
  for (const note of notes) ensurePath(note.folderPath).notes.push(note);
  const sort = (folders: FolderNode[]) => {
    folders.sort((a, b) => a.name.localeCompare(b.name));
    folders.forEach((folder) => {
      folder.notes.sort((a, b) => a.title.localeCompare(b.title));
      sort(folder.children);
    });
  };
  sort(root.children);
  return root.children;
}

function extractMarkdownTags(content: string): string[] {
  const plain = content.replace(/\x60{3}[\s\S]*?\x60{3}/g, " ").replace(/\x60[^\x60]*\x60/g, " ");
  const matches = plain.matchAll(/(?:^|[\s(])#([\p{L}][\p{L}\p{N}_/-]{0,63})/gu);
  return [...new Set([...matches].map((match) => match[1].replace(/\/+$/g, "").toLowerCase()).filter(Boolean))];
}
function noteSignature(note: Pick<NoteDocument, "title" | "folderPath" | "content">): string {
  return JSON.stringify([note.title, note.folderPath, note.content]);
}

function isLoopbackHost(): boolean {
  return ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname);
}

function countWords(value: string): number {
  return value.trim() ? value.trim().split(/\s+/).length : 0;
}

function getHeadings(value: string): string[] {
  return value.split("\n").filter((line) => /^#{1,6}\s/.test(line)).map((line) => line.replace(/^#{1,6}\s+/, ""));
}

function ToolbarButton({
  label,
  icon,
  active = false,
  onClick,
  className = "",
}: {
  label: string;
  icon: IconName;
  active?: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}) {
  return (
    <button className={`icon-button ${active ? "is-active" : ""} ${className}`} type="button" aria-label={label} title={label} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
}

export default function App() {
  const [notes, setNotes] = useState<NoteDocument[]>(() => readLocal(NOTES_KEY, starterNotes));
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const [trashNotes, setTrashNotes] = useState<NoteDocument[]>([]);
  const [storageMode, setStorageMode] = useState<StorageMode>("connecting");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("connecting");
  const [saveTrigger, setSaveTrigger] = useState(0);
  const [folderPaths, setFolderPaths] = useState<string[]>([]);
  const [tags, setTags] = useState<VaultTag[]>([]);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [noteLinks, setNoteLinks] = useState<NoteLinks>({ outgoing: [], backlinks: [] });
  const [vaultGraph, setVaultGraph] = useState<VaultGraph>({ nodes: [], edges: [] });
  const [engagements, setEngagements] = useState<PentestEngagement[]>([]);
  const [findings, setFindings] = useState<PentestFinding[]>([]);
  const [evidenceRecords, setEvidenceRecords] = useState<EvidenceRecord[]>([]);
  const [activeEngagementId, setActiveEngagementId] = useState("");
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const syncedNotesRef = useRef<Map<string, SyncSnapshot>>(new Map());
  const savingNotesRef = useRef<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState("welcome");
  const [openTabs, setOpenTabs] = useState<string[]>(["welcome"]);
  const [bookmarks, setBookmarks] = useState<string[]>(() => readLocal("pentest-workspace.bookmarks.v1", initialBookmarks));
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("files");
  const [rightTab, setRightTab] = useState<RightTab>("outline");
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set(["00 - Start Here", "Engagements", "Engagements/Internal Lab", "Knowledge", "Knowledge/Reconnaissance", "Knowledge/Web Security", "Knowledge/Command Reference", "Templates"]));
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readLocal(PREFS_KEY, { themeMode: "dark" as ThemeMode, accent: accentChoices[0].value }).themeMode);
  const [accent, setAccent] = useState(() => readLocal(PREFS_KEY, { themeMode: "dark" as ThemeMode, accent: accentChoices[0].value }).accent);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [splitMode, setSplitMode] = useState(false);
  const [secondaryId, setSecondaryId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [recoveryLocal, setRecoveryLocal] = useState<NoteDocument[]>(() => readLocal(`${NOTES_KEY}.pre-d1-backup`, []));
  const [recoveryRemote, setRecoveryRemote] = useState<NoteDocument[]>(() => readLocal(`${NOTES_KEY}.d1-conflict-copy`, []));
  const [recoveryOpen, setRecoveryOpen] = useState<boolean>(() => { try { return Boolean(localStorage.getItem(`${NOTES_KEY}.pre-d1-backup`) || localStorage.getItem(`${NOTES_KEY}.d1-conflict-copy`)); } catch { return false; } });
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [mobilePanel, setMobilePanel] = useState(false);
  const commandInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const evidenceFileInputRef = useRef<HTMLInputElement>(null);

  const selectedNote = notes.find((note) => note.id === selectedId) ?? notes[0] ?? null;
  const secondaryNote = notes.find((note) => note.id === secondaryId) ?? null;
  const folders = useMemo(() => buildFolderTree(notes, folderPaths), [notes, folderPaths]);
  const visibleNotes = useMemo(() => {
    if (storageMode === "d1" && (query.trim() || activeTag)) {
      const ids = new Set(searchResults.map((result) => result.id));
      return notes.filter((note) => ids.has(note.id));
    }
    const text = query.trim().toLowerCase();
    return notes.filter((note) =>
      (!text || note.title.toLowerCase().includes(text) || note.content.toLowerCase().includes(text) || note.folderPath.toLowerCase().includes(text)) &&
      (!activeTag || extractMarkdownTags(note.content).includes(activeTag)),
    );
  }, [notes, query, activeTag, searchResults, storageMode]);
  const tabNotes = openTabs.map((id) => notes.find((note) => note.id === id)).filter((note): note is NoteDocument => Boolean(note));
  const headings = selectedNote ? getHeadings(selectedNote.content) : [];
  const selectedNoteTags = selectedNote ? extractMarkdownTags(selectedNote.content) : [];
  const graphLayout = useMemo(() => {
    const visible = vaultGraph.nodes.slice(0, 10);
    if (visible.length === 0) return { nodes: [], edges: [] };
    const centerIndex = Math.max(0, visible.findIndex((node) => node.id === selectedId));
    const cx = 110;
    const cy = 94;
    const radius = visible.length === 1 ? 0 : 70;
    const nodes = visible.map((node, index) => {
      const ringIndex = index < centerIndex ? index : index - 1;
      const angle = visible.length <= 1 ? 0 : (ringIndex / Math.max(1, visible.length - 1)) * Math.PI * 2 - Math.PI / 2;
      return {
        ...node,
        x: index === centerIndex ? cx : cx + Math.cos(angle) * radius,
        y: index === centerIndex ? cy : cy + Math.sin(angle) * radius,
      };
    });
    const positions = new Map(nodes.map((node) => [node.id, node]));
    const edges = vaultGraph.edges.filter((edge) => positions.has(edge.source) && positions.has(edge.target)).map((edge) => ({
      ...edge,
      sourceNode: positions.get(edge.source)!,
      targetNode: positions.get(edge.target)!,
    }));
    return { nodes, edges };
  }, [vaultGraph, selectedId]);

  useEffect(() => {
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(notes)); } catch { setNotice("Browser cache is full; note changes may not survive a reload."); }
  }, [notes]);

  useEffect(() => {
    let active = true;

    async function connectToD1() {
      if (recoveryOpen) return;
      try {
        let cached = notesRef.current;
        let remote = await listNotes();
        let indexWarning = "";
        try {
          await reindexVault();
        } catch (error) {
          indexWarning = "Vault opened, but the search index could not be rebuilt within the safe D1 transaction limits. Existing indexes were preserved; search may be stale.";
          console.warn("Vault index rebuild was skipped; the existing index remains available.", error);
        }

        // Read the latest React state after network I/O, not just the cache
        // snapshot captured when the connection attempt began.
        cached = notesRef.current;
        if (remote.length === 0) {
          const seed = cached.length > 0 ? cached : starterNotes;
          for (const note of seed) await createRemoteNote(note);
          remote = await listNotes();
        } else {
          const remoteIds = new Set(remote.map((note) => note.id));
          const localOnly = cached.filter((note) => !remoteIds.has(note.id));
          for (const note of localOnly) await createRemoteNote(note);
          if (localOnly.length > 0) remote = await listNotes();
        }

        if (!active) return;

        // Any remaining mismatch means a local edit raced the connection, or
        // the browser and D1 already contained different versions. Keep the
        // browser copy open and save both sides before allowing another sync.
        cached = notesRef.current;
        const remoteById = new Map(remote.map((note) => [note.id, note]));
        const unresolvedLocal = cached.filter((localNote) => {
          const remoteNote = remoteById.get(localNote.id);
          return !remoteNote || noteSignature(localNote) !== noteSignature(remoteNote);
        });
        if (unresolvedLocal.length > 0) {
          let snapshotsSaved = true;
          try {
            localStorage.setItem(`${NOTES_KEY}.pre-d1-backup`, JSON.stringify(cached));
            localStorage.setItem(`${NOTES_KEY}.d1-conflict-copy`, JSON.stringify(remote));
          } catch {
            snapshotsSaved = false;
          }
          setRecoveryLocal(cached);
          setRecoveryRemote(remote);
          setRecoveryOpen(true);
          setNotes(cached);
          setStorageMode(snapshotsSaved ? "local" : "unavailable");
          setSaveStatus("error");
          setNotice(snapshotsSaved
            ? "Sync paused: local notes differ from the server. Both copies were preserved in this browser; review the recovery snapshots before reconnecting."
            : "Sync paused: local notes differ from the server. The local copy remains open in this tab, but a recovery snapshot could not be saved. Do not reload or clear browser data.");
          return;
        }

        const [remoteFolders, remoteTags, remoteGraph] = await Promise.all([listFolders(), listTags(), getVaultGraph()]);

        // Sidebar requests above are also asynchronous. Check once more just
        // before replacing React state so edits during those requests survive.
        const latestLocal = notesRef.current;
        const latestRemoteById = new Map(remote.map((note) => [note.id, note]));
        const changedDuringSidebarLoad = latestLocal.some((localNote) => {
          const remoteNote = latestRemoteById.get(localNote.id);
          return !remoteNote || noteSignature(localNote) !== noteSignature(remoteNote);
        });
        if (changedDuringSidebarLoad) {
          let snapshotsSaved = true;
          try {
            localStorage.setItem(`${NOTES_KEY}.pre-d1-backup`, JSON.stringify(latestLocal));
            localStorage.setItem(`${NOTES_KEY}.d1-conflict-copy`, JSON.stringify(remote));
          } catch {
            snapshotsSaved = false;
          }
          setRecoveryLocal(latestLocal);
          setRecoveryRemote(remote);
          setRecoveryOpen(true);
          setNotes(latestLocal);
          setStorageMode(snapshotsSaved ? "local" : "unavailable");
          setSaveStatus("error");
          setNotice(snapshotsSaved
            ? "Sync paused: local notes changed while the server connection was opening. Both copies were preserved in this browser; review the recovery snapshots before reconnecting."
            : "Sync paused: local notes changed while the server connection was opening. The local copy remains open in this tab, but a recovery snapshot could not be saved. Do not reload or clear browser data.");
          return;
        }

        syncedNotesRef.current = new Map(
          remote.map((note) => [note.id, {
            revision: note.revision,
            signature: noteSignature(note),
          }]),
        );

        setFolderPaths(remoteFolders.map((folder) => folder.path));
        setTags(remoteTags);
        setVaultGraph(remoteGraph);
        setNotes(remote);
        setSelectedId((current) => remote.some((note) => note.id === current) ? current : (remote[0]?.id ?? ""));
        setOpenTabs((current) => {
          const valid = current.filter((id) => remote.some((note) => note.id === id));
          return valid.length > 0 ? valid : (remote[0] ? [remote[0].id] : []);
        });
        setStorageMode("d1");
        setSaveStatus("saved");
        if (indexWarning) setNotice(indexWarning);
      } catch (error) {
        if (!active) return;

        if (isLoopbackHost()) {
          setStorageMode("local");
          setSaveStatus("local");
          setNotice("Local D1 is not ready yet. Notes are using this browser's cache until the migration is applied.");
        } else {
          setStorageMode("unavailable");
          setSaveStatus("unavailable");
          setNotice("Cloud storage is unavailable. Your browser cache is retained; no remote save is being claimed.");
        }

        if (error instanceof NotesApiError) {
          console.warn("Notes API is not ready:", error.code, error.message);
        } else {
          console.warn("Notes API connection failed:", error);
        }
      }
    }

    void connectToD1();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (storageMode === "local") {
      setSaveStatus("local");
      return;
    }
    if (storageMode !== "d1" || recoveryOpen) return;

    const timer = window.setTimeout(async () => {
      let hadError = false;

      for (const note of notes) {
        if (savingNotesRef.current.has(note.id)) continue;

        const signature = noteSignature(note);
        const snapshot = syncedNotesRef.current.get(note.id);
        if (snapshot?.signature === signature) continue;

        savingNotesRef.current.add(note.id);
        setSaveStatus("saving");

        try {
          const saved = snapshot
            ? await updateRemoteNote(note, snapshot.revision)
            : await createRemoteNote(note);

          syncedNotesRef.current.set(note.id, {
            revision: saved.revision,
            signature: noteSignature(note),
          });

          setNotes((current) => current.map((item) => item.id === saved.id
            ? { ...item, revision: saved.revision, createdAt: saved.createdAt, updatedAt: saved.updatedAt }
            : item));
          const [remoteFolders, remoteTags, remoteGraph] = await Promise.all([listFolders(), listTags(), getVaultGraph()]);
          setFolderPaths(remoteFolders.map((folder) => folder.path));
          setTags(remoteTags);
          setVaultGraph(remoteGraph);
        } catch (error) {
          hadError = true;
          if (error instanceof NotesApiError && error.code === "REVISION_CONFLICT") {
            setSaveStatus("conflict");
            setNotice("Save conflict: your local edit is retained. Compare it with the latest D1 revision before retrying.");
          } else {
            setSaveStatus("error");
            setNotice("A note could not be synchronized. Your local edit is retained in this browser.");
          }
          break;
        } finally {
          savingNotesRef.current.delete(note.id);
        }
      }

      if (!hadError) setSaveStatus("saved");
    }, 650);

    return () => window.clearTimeout(timer);
  }, [notes, storageMode, saveTrigger]);

  useEffect(() => {
    if (storageMode !== "d1") return;
    const timer = window.setTimeout(async () => {
      try {
        const results = await searchVault(query, activeTag ?? undefined);
        setSearchResults(results);
      } catch (error) {
        console.warn("Vault search failed", error);
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [query, activeTag, storageMode]);

  useEffect(() => {
    if (storageMode !== "d1" || !selectedId) return;
    let active = true;
    void getNoteLinks(selectedId).then((result) => {
      if (active) setNoteLinks(result);
    }).catch((error) => console.warn("Note relationship lookup failed", error));
    return () => { active = false; };
  }, [selectedId, storageMode, notes]);

  useEffect(() => {
    if (storageMode !== "d1" || !selectedId) {
      setEngagements([]);
      setFindings([]);
      setEvidenceRecords([]);
      setSelectedFindingId(null);
      return;
    }
    let active = true;
    void Promise.all([
      listEngagements(),
      listFindings({ noteId: selectedId }),
      listEvidenceRecords({ noteId: selectedId }),
    ]).then(([remoteEngagements, remoteFindings, remoteRecords]) => {
      if (!active) return;
      setEngagements(remoteEngagements);
      setFindings(remoteFindings);
      setEvidenceRecords(remoteRecords);
      setSelectedFindingId((current) => remoteFindings.some((finding) => finding.id === current) ? current : null);
    }).catch((error) => {
      if (active) console.warn("Evidence workspace lookup failed", error);
    });
    return () => { active = false; };
  }, [selectedId, storageMode]);

  useEffect(() => {
    try { localStorage.setItem("pentest-workspace.bookmarks.v1", JSON.stringify(bookmarks)); } catch { /* Browser storage is optional in this prototype. */ }
  }, [bookmarks]);

  useEffect(() => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ themeMode, accent })); } catch { /* Browser storage is optional in this prototype. */ }
  }, [themeMode, accent]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setCommandOpen(true);
        setCommandQuery("");
      } else if (modifier && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSidebarTab("search");
        setLeftOpen(true);
        setMobilePanel(true);
      } else if (modifier && event.key.toLowerCase() === "n") {
        event.preventDefault();
        createNote();
      } else if (modifier && event.key.toLowerCase() === "s") {
        event.preventDefault();
        setSaveTrigger((current) => current + 1);
        setNotice(storageMode === "d1" ? "Queued pending changes for synchronization." : "Changes are cached in this browser.");
      } else if (modifier && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setSidebarTab("search");
        setLeftOpen(true);
        searchInputRef.current?.focus();
      } else if (event.key === "Escape") {
        setCommandOpen(false);
        setSettingsOpen(false);
        setContextMenu(null);
        setNotice("");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  useEffect(() => {
    if (commandOpen) commandInputRef.current?.focus();
  }, [commandOpen]);

  useEffect(() => {
    if (sidebarTab === "search" && leftOpen) searchInputRef.current?.focus();
  }, [sidebarTab, leftOpen]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function openNote(id: string) {
    if (!notes.some((note) => note.id === id)) return;
    setSelectedId(id);
    setOpenTabs((current) => current.includes(id) ? current : [...current, id]);
    setEditing(false);
    setContextMenu(null);
    setMobilePanel(false);
  }

  function createNote(folderPath = "00 - Inbox") {
    const titleInput = window.prompt("New note name", "Untitled");
    if (!titleInput?.trim()) return;
    const baseTitle = titleInput.trim().replace(/\.md$/i, "");
    const id = `note-${crypto.randomUUID()}`;
    const created: NoteDocument = {
      id,
      title: `${baseTitle}.md`,
      folderPath,
      content: `# ${baseTitle}\n\nStart writing your note here.\n`,
      updatedAt: new Date().toISOString(),
    };
    setNotes((current) => [...current, created]);
    setOpenTabs((current) => [...current, id]);
    setSelectedId(id);
    setEditing(true);
    setSidebarTab("files");
    setLeftOpen(true);
    const ancestors = folderPath.split("/").map((_, index, parts) => parts.slice(0, index + 1).join("/"));
    setExpandedFolders((current) => new Set([...current, ...ancestors]));
    setFolderPaths((current) => [...new Set([...current, ...ancestors])]);
    setNotice("New note created");
  }

  function updateSelectedContent(content: string) {
    if (!selectedNote) return;
    setNotes((current) => current.map((note) => note.id === selectedNote.id ? { ...note, content, updatedAt: new Date().toISOString() } : note));
  }

  function closeTab(id: string) {
    const remaining = openTabs.filter((tabId) => tabId !== id);
    setOpenTabs(remaining);
    if (selectedId === id) {
      const nextId = remaining[remaining.length - 1] ?? notes.find((note) => note.id !== id)?.id;
      if (nextId) setSelectedId(nextId);
    }
  }

  async function createFolder(parentPath = "") {
    const nameInput = window.prompt("New folder name", "");
    if (!nameInput?.trim()) return;
    const segments = nameInput.trim().replace(/\\/g, "/").split("/").map((part) => part.trim()).filter(Boolean);
    if (segments.length === 0 || segments.some((part) => part === "." || part === "..")) return;
    const path = [parentPath, ...segments].filter(Boolean).join("/");
    try {
      if (storageMode === "d1") await createRemoteFolder(path);
      const paths = path.split("/").map((_, index, parts) => parts.slice(0, index + 1).join("/"));
      setFolderPaths((current) => [...new Set([...current, ...paths])]);
      setExpandedFolders((current) => new Set([...current, ...paths.slice(0, -1)]));
      setNotice("Folder created");
    } catch (error) {
      setNotice(error instanceof NotesApiError ? error.message : "Could not create folder.");
    }
  }

  async function renameFolder(path: string) {
    const currentName = path.split("/").pop() ?? path;
    const nameInput = window.prompt("Rename folder", currentName);
    if (!nameInput?.trim()) return;
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const nextName = nameInput.trim();
    const nextPath = parent ? `${parent}/${nextName}` : nextName;
    try {
      if (storageMode === "d1") {
        await renameRemoteFolder(path, nextPath);
        const remote = await listNotes();
        syncedNotesRef.current = new Map(remote.map((note) => [note.id, { revision: note.revision, signature: noteSignature(note) }]));
        setNotes(remote);
      } else {
        setNotes((current) => current.map((note) => note.folderPath === path || note.folderPath.startsWith(`${path}/`)
          ? { ...note, folderPath: nextPath + note.folderPath.slice(path.length), updatedAt: new Date().toISOString() }
          : note));
      }
      setFolderPaths((current) => current.map((folder) => folder === path || folder.startsWith(`${path}/`)
        ? nextPath + folder.slice(path.length) : folder));
      setExpandedFolders((current) => new Set([...current].map((folder) => folder === path || folder.startsWith(`${path}/`)
        ? nextPath + folder.slice(path.length) : folder)));
      setNotice("Folder renamed");
    } catch (error) {
      setNotice(error instanceof NotesApiError ? error.message : "Could not rename folder.");
    }
    setContextMenu(null);
  }

  async function removeFolder(path: string) {
    if (!window.confirm(`Delete the empty folder "${path}"?`)) return;
    try {
      if (storageMode === "d1") await deleteRemoteFolder(path);
      setFolderPaths((current) => current.filter((folder) => folder !== path && !folder.startsWith(`${path}/`)));
      setExpandedFolders((current) => new Set([...current].filter((folder) => folder !== path && !folder.startsWith(`${path}/`))));
      setNotice("Folder deleted");
    } catch (error) {
      setNotice(error instanceof NotesApiError ? error.message : "Folder could not be deleted. It may not be empty.");
    }
    setContextMenu(null);
  }

  function toggleFolder(path: string) {
    setExpandedFolders((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function toggleBookmark(id: string) {
    setBookmarks((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
    setContextMenu(null);
  }

  function renameNote(id: string) {
    const note = notes.find((item) => item.id === id);
    if (!note) return;
    const title = window.prompt("Rename note", note.title.replace(/\.md$/i, ""));
    if (!title?.trim()) return;
    setNotes((current) => current.map((item) => item.id === id ? { ...item, title: `${title.trim().replace(/\.md$/i, "")}.md`, updatedAt: new Date().toISOString() } : item));
    setContextMenu(null);
  }

  function duplicateNote(id: string) {
    const note = notes.find((item) => item.id === id);
    if (!note) return;
    const copy: NoteDocument = { id: `note-${crypto.randomUUID()}`, title: `Copy of ${note.title}`, folderPath: note.folderPath, content: note.content, updatedAt: new Date().toISOString() };
    setNotes((current) => [...current, copy]);
    setOpenTabs((current) => [...current, copy.id]);
    setSelectedId(copy.id);
    setEditing(false);
    setContextMenu(null);
    setNotice("Note duplicated");
  }

  async function deleteNote(id: string) {
    const note = notes.find((item) => item.id === id);
    if (!note || !window.confirm(`Move "${note.title}" to the deleted items area?`)) return;
    if (storageMode === "d1") {
      try {
        await deleteRemoteNote(id);
        syncedNotesRef.current.delete(id);
      } catch {
        setSaveStatus("error");
        setNotice("The note was not deleted remotely. It remains in the workspace.");
        return;
      }
    }
    setNotes((current) => current.filter((item) => item.id !== id));
    setOpenTabs((current) => current.filter((item) => item !== id));
    setBookmarks((current) => current.filter((item) => item !== id));
    if (selectedId === id) {
      const next = notes.find((item) => item.id !== id);
      setSelectedId(next?.id ?? "");
    }
    setContextMenu(null);
    setNotice(storageMode === "d1" ? "Note moved to deleted items." : "Note removed from this browser.");
  }

  async function refreshEvidenceWorkspace(noteId: string) {
    const [remoteEngagements, remoteFindings, remoteRecords] = await Promise.all([
      listEngagements(),
      listFindings({ noteId }),
      listEvidenceRecords({ noteId }),
    ]);
    setEngagements(remoteEngagements);
    setFindings(remoteFindings);
    setEvidenceRecords(remoteRecords);
    setSelectedFindingId((current) => remoteFindings.some((finding) => finding.id === current) ? current : null);
  }

  async function addEngagement() {
    const name = window.prompt("Engagement name", "Internal Lab Assessment");
    if (!name?.trim()) return;
    const scopeSummary = window.prompt("Authorized scope summary", "Systems and applications explicitly approved for testing.");
    if (scopeSummary === null) return;
    setEvidenceBusy(true);
    try {
      const engagement = await createEngagement({ name: name.trim(), scopeSummary: scopeSummary.trim(), status: "active" });
      const updated = await listEngagements();
      setEngagements(updated);
      setActiveEngagementId(engagement.id);
      setNotice("Engagement created");
    } catch (error) {
      setNotice(error instanceof NotesApiError ? error.message : "Could not create engagement.");
    } finally {
      setEvidenceBusy(false);
    }
  }

  async function addFinding() {
    if (!selectedNote) return;
    const title = window.prompt("Finding title", "Example: Missing authorization check");
    if (!title?.trim()) return;
    const target = window.prompt("Affected target or asset", "");
    if (target === null) return;
    const summary = window.prompt("Finding summary", "");
    if (summary === null) return;
    setEvidenceBusy(true);
    try {
      const finding = await createFinding({
        noteId: selectedNote.id,
        engagementId: activeEngagementId || null,
        title: title.trim(),
        target: target.trim(),
        summary: summary.trim(),
        severity: "medium",
      });
      await refreshEvidenceWorkspace(selectedNote.id);
      setSelectedFindingId(finding.id);
      setNotice("Finding created");
    } catch (error) {
      setNotice(error instanceof NotesApiError ? error.message : "Could not create finding.");
    } finally {
      setEvidenceBusy(false);
    }
  }

  async function attachEvidenceFile(file: File) {
    if (!selectedNote) return;
    const title = window.prompt("Evidence title", file.name);
    if (!title?.trim()) return;
    const description = window.prompt("What does this evidence demonstrate?", "");
    if (description === null) return;
    const extension = file.name.split(".").pop()?.toLowerCase();
    const evidenceType = ["png", "jpg", "jpeg", "webp", "gif"].includes(extension ?? "")
      ? "screenshot" as const
      : ["log", "txt"].includes(extension ?? "")
        ? "log" as const
        : ["har", "json", "xml", "csv"].includes(extension ?? "")
          ? "request-response" as const
          : extension === "pdf" || extension === "md"
            ? "document" as const
            : "file" as const;
    setEvidenceBusy(true);
    try {
      const record = await createEvidenceRecord({
        noteId: selectedNote.id,
        findingId: selectedFindingId,
        title: title.trim(),
        description: description.trim(),
        evidenceType,
      });
      const attachment = await uploadEvidenceAttachment(record.id, file);
      await refreshEvidenceWorkspace(selectedNote.id);
      setNotice(`Attached ${attachment.filename} · ${(attachment.sizeBytes / 1024).toFixed(1)} KB`);
    } catch (error) {
      setNotice(error instanceof NotesApiError ? error.message : "Evidence upload failed. Check the file and R2 configuration.");
      try { await refreshEvidenceWorkspace(selectedNote.id); } catch { /* Keep the original upload error visible. */ }
    } finally {
      setEvidenceBusy(false);
    }
  }

  async function removeEvidenceAttachment(attachmentId: string) {
    if (!selectedNote || !window.confirm("Permanently delete this evidence file from R2?")) return;
    setEvidenceBusy(true);
    try {
      await deleteEvidenceAttachment(attachmentId);
      await refreshEvidenceWorkspace(selectedNote.id);
      setNotice("Evidence file deleted");
    } catch (error) {
      setNotice(error instanceof NotesApiError ? error.message : "Could not delete the evidence file.");
    } finally {
      setEvidenceBusy(false);
    }
  }

  async function removeEvidenceRecord(recordId: string) {
    if (!selectedNote || !window.confirm("Delete this evidence entry and all of its stored files?")) return;
    setEvidenceBusy(true);
    try {
      await deleteEvidenceRecord(recordId);
      await refreshEvidenceWorkspace(selectedNote.id);
      setNotice("Evidence entry deleted");
    } catch (error) {
      setNotice(error instanceof NotesApiError ? error.message : "Could not delete this evidence entry.");
    } finally {
      setEvidenceBusy(false);
    }
  }

  async function changeFindingStatus(findingId: string, status: PentestFinding["status"]) {
    try {
      await updateFinding(findingId, { status });
      if (selectedNote) await refreshEvidenceWorkspace(selectedNote.id);
    } catch (error) {
      setNotice(error instanceof NotesApiError ? error.message : "Could not update finding status.");
    }
  }

  async function openTrash() {
    setSidebarTab("trash");
    setLeftOpen(true);
    setMobilePanel(true);
    if (storageMode !== "d1") {
      setNotice("Trash is available while connected to the private vault.");
      return;
    }
    try {
      setTrashNotes(await listTrashNotes());
    } catch (error) {
      setNotice(error instanceof NotesApiError ? error.message : "Could not load deleted notes.");
    }
  }

  async function restoreFromTrash(id: string) {
    try {
      const restored = await restoreTrashNote(id);
      setNotes((current) => [...current.filter((note) => note.id !== restored.id), restored]);
      syncedNotesRef.current.set(restored.id, { revision: restored.revision, signature: noteSignature(restored) });
      setTrashNotes((current) => current.filter((note) => note.id !== id));
      setSelectedId(restored.id);
      setOpenTabs((current) => current.includes(restored.id) ? current : [...current, restored.id]);
      setNotice("Note restored from Trash.");
      try {
        const [remoteFolders, remoteTags, remoteGraph] = await Promise.all([listFolders(), listTags(), getVaultGraph()]);
        setFolderPaths(remoteFolders.map((folder) => folder.path));
        setTags(remoteTags);
        setVaultGraph(remoteGraph);
      } catch { /* The note restore has already committed. */ }
    } catch (error) {
      setNotice(error instanceof NotesApiError ? error.message : "Could not restore this note.");
    }
  }

  async function resolveRecovery(choice: "local" | "remote" | "both") {
    if (recoveryBusy) return;
    setRecoveryBusy(true);
    try {
      const local = recoveryLocal;
      const remote = await listNotes();
      const remoteById = new Map(remote.map((note) => [note.id, note]));

      if (choice !== "remote") {
        for (const localNote of local) {
          const remoteNote = remoteById.get(localNote.id);
          const differs = !remoteNote || noteSignature(localNote) !== noteSignature(remoteNote);
          if (!differs) continue;
          if (choice === "both" && remoteNote) {
            const digest = await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(`${localNote.id}\\0${noteSignature(localNote)}`),
            );
            const recoverySuffix = Array.from(new Uint8Array(digest).slice(0, 16))
              .map((byte) => byte.toString(16).padStart(2, "0"))
              .join("");
            const recoveredId = `recovered-${recoverySuffix}`;
            if (!remoteById.has(recoveredId)) {
              const recovered: NoteDocument = {
                ...localNote,
                id: recoveredId,
                title: `Recovered — ${localNote.title.replace(/^Recovered — /, "")}`,
                updatedAt: new Date().toISOString(),
              };
              await createRemoteNote(recovered);
              remoteById.set(recoveredId, recovered as PersistedNote);
            }
          } else if (remoteNote) {
            await updateRemoteNote(localNote, remoteNote.revision);
          } else {
            await createRemoteNote(localNote);
          }
        }
      }

      const [latest, remoteFolders, remoteTags, remoteGraph] = await Promise.all([
        listNotes(), listFolders(), listTags(), getVaultGraph(),
      ]);
      syncedNotesRef.current = new Map(latest.map((note) => [note.id, {
        revision: note.revision,
        signature: noteSignature(note),
      }]));
      setNotes(latest);
      setFolderPaths(remoteFolders.map((folder) => folder.path));
      setTags(remoteTags);
      setVaultGraph(remoteGraph);
      setOpenTabs((current) => {
        const valid = current.filter((id) => latest.some((note) => note.id === id));
        return valid.length ? valid : (latest[0] ? [latest[0].id] : []);
      });
      setSelectedId((current) => latest.some((note) => note.id === current) ? current : (latest[0]?.id ?? ""));
      localStorage.removeItem(`${NOTES_KEY}.pre-d1-backup`);
      localStorage.removeItem(`${NOTES_KEY}.d1-conflict-copy`);
      setRecoveryLocal([]);
      setRecoveryRemote([]);
      setRecoveryOpen(false);
      setStorageMode("d1");
      setSaveStatus("saved");
      setNotice(choice === "local"
        ? "Local versions were restored to D1. Sync is active again."
        : choice === "both"
          ? "Both versions were preserved. Local conflicts were saved as separate recovered notes."
          : "Server versions retained. The local conflict snapshot was cleared.");
    } catch (error) {
      setSaveStatus("error");
      setNotice(error instanceof NotesApiError ? error.message : "Recovery could not be completed. Both snapshots have been retained; retry without clearing browser storage.");
    } finally {
      setRecoveryBusy(false);
    }
  }

  function openSettings() {
    setSettingsOpen(true);
    setContextMenu(null);
    setCommandOpen(false);
  }

  const commandItems = [
    { label: "Create new note", hint: "Ctrl N", icon: "filePlus" as IconName, action: () => createNote() },
    { label: "Search in vault", hint: "Ctrl Shift F", icon: "search" as IconName, action: () => { setSidebarTab("search"); setLeftOpen(true); setCommandOpen(false); } },
    { label: "Open bookmarks", hint: "", icon: "bookmark" as IconName, action: () => { setSidebarTab("bookmarks"); setLeftOpen(true); setCommandOpen(false); } },
    { label: "Open graph view", hint: "", icon: "graph" as IconName, action: () => { setSidebarTab("graph"); setLeftOpen(true); setCommandOpen(false); } },
    { label: "Open Pentest workspace", hint: "", icon: "shield" as IconName, action: () => { setSidebarTab("pentest"); setCommandOpen(false); } },
    { label: "Create new folder", hint: "", icon: "folder" as IconName, action: () => { void createFolder(); setCommandOpen(false); } },
    { label: "Toggle current note bookmark", hint: "", icon: "star" as IconName, action: () => { if (selectedNote) toggleBookmark(selectedNote.id); setCommandOpen(false); } },
    { label: "Open Trash", hint: "", icon: "trash" as IconName, action: () => { void openTrash(); setCommandOpen(false); } },
    { label: "Rebuild search index", hint: "", icon: "refresh" as IconName, action: async () => { setCommandOpen(false); if (storageMode !== "d1") { setNotice("Connect to D1 before rebuilding the search index."); return; } try { await reindexVault(); const [nextTags,nextGraph] = await Promise.all([listTags(),getVaultGraph()]); setTags(nextTags); setVaultGraph(nextGraph); setNotice("Search, tags and link indexes rebuilt."); } catch (error) { setNotice(error instanceof NotesApiError ? error.message : "Index rebuild failed."); } } },
    { label: "Toggle left sidebar", hint: "", icon: "panelLeft" as IconName, action: () => { setLeftOpen((value) => !value); setCommandOpen(false); } },
    { label: "Toggle right sidebar", hint: "", icon: "panelRight" as IconName, action: () => { setRightOpen((value) => !value); setCommandOpen(false); } },
    { label: "Toggle reading / editing", hint: "", icon: "edit" as IconName, action: () => { setEditing((value) => !value); setCommandOpen(false); } },
    { label: "Toggle split view", hint: "", icon: "split" as IconName, action: () => { setSplitMode((value) => !value); setCommandOpen(false); } },
    { label: "Settings", hint: "", icon: "settings" as IconName, action: openSettings },
  ];
  const filteredCommands = commandItems.filter((item) => item.label.toLowerCase().includes(commandQuery.toLowerCase()));

  const renderNoteRow = (note: NoteDocument, depth: number) => (
    <div className="tree-note-wrap" key={note.id}>
      <button
        className={`tree-note ${selectedId === note.id ? "is-selected" : ""}`}
        style={{ paddingLeft: 12 + depth * 14 }}
        type="button"
        onClick={() => openNote(note.id)}
        onContextMenu={(event) => { event.preventDefault(); setContextMenu({ x: event.clientX, y: event.clientY, noteId: note.id }); }}
        title={note.title}
      >
        <Icon name="fileText" size={14} />
        <span>{note.title}</span>
        {bookmarks.includes(note.id) && <Icon name="star" size={11} className="tree-note-star" />}
      </button>
    </div>
  );

  const renderFolder = (folder: FolderNode, depth = 0): ReactNode => {
    const expanded = expandedFolders.has(folder.path);
    const groupVisible = folder.notes.filter((note) => visibleNotes.some((item) => item.id === note.id));
    const childrenVisible = folder.children.filter((child) => {
      const includes = (candidate: FolderNode): boolean => candidate.notes.some((note) => visibleNotes.some((item) => item.id === note.id)) || candidate.children.some(includes);
      return includes(child);
    });
    if (query && groupVisible.length === 0 && childrenVisible.length === 0) return null;
    return (
      <div className="tree-folder" key={folder.path}>
        <button className="tree-folder-button" style={{ paddingLeft: 10 + depth * 13 }} type="button" onClick={() => toggleFolder(folder.path)} onContextMenu={(event) => { event.preventDefault(); setContextMenu({ x: Math.min(event.clientX, window.innerWidth - 220), y: Math.min(event.clientY, window.innerHeight - 250), folderPath: folder.path }); }}>
          <Icon name={expanded ? "chevronDown" : "chevronRight"} size={13} />
          <Icon name={expanded ? "folderOpen" : "folder"} size={15} />
          <span>{folder.name}</span>
          <small>{folder.notes.length + folder.children.reduce((sum, child) => sum + child.notes.length, 0)}</small>
        </button>
        {expanded && (
          <div className="tree-children">
            {groupVisible.map((note) => renderNoteRow(note, depth + 1))}
            {childrenVisible.map((child) => renderFolder(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  const openContextMenu = (event: MouseEvent, noteId?: string) => {
    event.preventDefault();
    setContextMenu({ x: Math.min(event.clientX, window.innerWidth - 220), y: Math.min(event.clientY, window.innerHeight - 250), noteId });
  };

  const openLinkedNote = (title: string) => {
    const found = notes.find((note) => note.title.toLowerCase() === title.toLowerCase() || note.title.replace(/\.md$/i, "").toLowerCase() === title.toLowerCase());
    if (found) openNote(found.id);
    else setNotice(`No note found for "${title}"`);
  };

  const style = { "--accent": accent } as CSSProperties;

  return (
    <div className={`app-shell theme-${themeMode}`} style={style}>
      <header className="titlebar">
        <div className="titlebar-brand">
          <span className="app-mark">O</span>
          <span className="titlebar-name">Pentest Vault</span>
          <span className="titlebar-separator">/</span>
          <span className="titlebar-subtitle">Personal knowledge workspace</span>
        </div>
        <div className="titlebar-actions">
          <button className="global-search-trigger" type="button" onClick={() => { setSidebarTab("search"); setLeftOpen(true); searchInputRef.current?.focus(); }}>
            <Icon name="search" size={14} />
            <span>Search vault</span>
            <kbd>Ctrl K</kbd>
          </button>
          <ToolbarButton label="Command palette" icon="command" onClick={() => setCommandOpen(true)} />
          <ToolbarButton label="Settings" icon="settings" onClick={openSettings} />
        </div>
      </header>

      <div className={`workspace-layout ${leftOpen ? "" : "left-collapsed"} ${rightOpen ? "" : "right-collapsed"} ${mobilePanel ? "mobile-panel-open" : ""}`}>
        <nav className="ribbon" aria-label="Workspace navigation">
          <div className="ribbon-top">
            <ToolbarButton label="File explorer" icon="files" active={sidebarTab === "files"} onClick={() => { setSidebarTab("files"); setLeftOpen(true); setMobilePanel(true); }} />
            <ToolbarButton label="Search" icon="search" active={sidebarTab === "search"} onClick={() => { setSidebarTab("search"); setLeftOpen(true); setMobilePanel(true); }} />
            <ToolbarButton label="Graph view" icon="graph" active={sidebarTab === "graph"} onClick={() => { setSidebarTab("graph"); setLeftOpen(true); setMobilePanel(true); }} />
            <ToolbarButton label="Pentest workspace" icon="target" active={sidebarTab === "pentest"} onClick={() => { setSidebarTab("pentest"); setLeftOpen(true); setMobilePanel(true); }} />
            <ToolbarButton label="Bookmarks" icon="bookmark" active={sidebarTab === "bookmarks"} onClick={() => { setSidebarTab("bookmarks"); setLeftOpen(true); setMobilePanel(true); }} />
            <ToolbarButton label="Tags" icon="tag" active={sidebarTab === "tags"} onClick={() => { setSidebarTab("tags"); setLeftOpen(true); setMobilePanel(true); }} />
            <ToolbarButton label="Trash" icon="trash" active={sidebarTab === "trash"} onClick={() => void openTrash()} />
          </div>
          <div className="ribbon-bottom">
            <ToolbarButton label="Settings" icon="settings" onClick={openSettings} />
          </div>
        </nav>

        <aside className="left-sidebar" aria-label="Navigation panel">
          <div className="sidebar-topline">
            <span>{sidebarTab === "files" ? "FILE EXPLORER" : sidebarTab === "search" ? "SEARCH" : sidebarTab === "graph" ? "GRAPH VIEW" : sidebarTab === "tags" ? "TAGS" : sidebarTab === "pentest" ? "PENTEST WORKSPACE" : sidebarTab === "trash" ? "TRASH" : "BOOKMARKS"}</span>
            <div>
              {sidebarTab === "files" && <><ToolbarButton label="New folder" icon="folder" onClick={() => createFolder()} /><ToolbarButton label="New note" icon="filePlus" onClick={() => createNote()} /></>}
              <ToolbarButton label="Collapse sidebar" icon="panelLeftClose" onClick={() => { setLeftOpen(false); setMobilePanel(false); }} />
            </div>
          </div>

          {sidebarTab === "files" && (
            <div className="sidebar-content">
              <div className="vault-heading">
                <div className="vault-heading-title"><Icon name="chevronDown" size={13} /><strong>PENTEST VAULT</strong></div>
                <div className="vault-heading-actions"><button type="button" className="subtle-button" title="New folder" onClick={() => createFolder()}><Icon name="folder" size={14} /></button><button type="button" className="subtle-button" title="New note" onClick={() => createNote()}><Icon name="plus" size={15} /></button></div>
              </div>
              <div className="file-tree">{folders.map((folder) => renderFolder(folder))}</div>
              <div className="sidebar-footer-label"><Icon name="lock" size={12} /> Private local workspace</div>
            </div>
          )}

          {sidebarTab === "search" && (
            <div className="sidebar-content search-panel">
              <label className="sidebar-search">
                <Icon name="search" size={14} />
                <input ref={searchInputRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search notes and content…" />
                {query && <button type="button" onClick={() => setQuery("")} aria-label="Clear search"><Icon name="x" size={13} /></button>}
              </label>
              {activeTag && <button type="button" className="active-tag-filter" onClick={() => setActiveTag(null)}><Icon name="tag" size={12} /> #{activeTag} <Icon name="x" size={12} /></button>}
              <div className="search-summary">{visibleNotes.length} matching {visibleNotes.length === 1 ? "note" : "notes"}</div>
              {visibleNotes.map((note) => (
                <button className={`search-result ${note.id === selectedId ? "is-selected" : ""}`} type="button" key={note.id} onClick={() => openNote(note.id)}>
                  <Icon name="fileText" size={14} />
                  <span><strong>{note.title}</strong><small>{note.folderPath}</small></span>
                </button>
              ))}
              {visibleNotes.length === 0 && <div className="panel-empty">No matching notes.</div>}
            </div>
          )}

          {sidebarTab === "trash" && (
            <div className="sidebar-content">
              <div className="panel-section-heading">DELETED NOTES · {trashNotes.length}</div>
              {storageMode !== "d1" ? (
                <div className="panel-empty">Connect to the private vault to view and restore deleted notes.</div>
              ) : (
                <>
                  <div className="search-summary">Restore a note to return it to its original folder.</div>
                  {trashNotes.map((note) => (
                    <div className="bookmark-row" key={note.id}>
                      <Icon name="trash" size={13} />
                      <span><strong>{note.title}</strong><small>{note.folderPath} · {new Date(note.updatedAt).toLocaleString()}</small></span>
                      <button type="button" className="subtle-button" onClick={() => void restoreFromTrash(note.id)} title="Restore note"><Icon name="refresh" size={13} /></button>
                    </div>
                  ))}
                  {trashNotes.length === 0 && <div className="panel-empty">Trash is empty.</div>}
                </>
              )}
            </div>
          )}

          {sidebarTab === "bookmarks" && (
            <div className="sidebar-content">
              <div className="panel-section-heading">SAVED NOTES</div>
              {bookmarks.map((id) => notes.find((note) => note.id === id)).filter((note): note is NoteDocument => Boolean(note)).map((note) => (
                <button className="bookmark-row" key={note.id} type="button" onClick={() => openNote(note.id)}>
                  <Icon name="star" size={14} /><span>{note.title}</span>
                </button>
              ))}
              {bookmarks.length === 0 && <div className="panel-empty">Bookmark notes from their context menu.</div>}
            </div>
          )}

          {sidebarTab === "tags" && (
            <div className="sidebar-content tags-panel">
              <div className="panel-section-heading">TAGS IN THIS VAULT</div>
              {tags.map((tag) => <button className={activeTag === tag.tag ? "tag-list-row is-active" : "tag-list-row"} key={tag.tag} type="button" onClick={() => { setActiveTag(tag.tag); setSidebarTab("search"); setLeftOpen(true); }}><Icon name="hash" size={13} /><span>{tag.displayName}</span><small>{tag.noteCount}</small></button>)}
              {tags.length === 0 && <div className="panel-empty">Add #tags in Markdown notes. They will be indexed automatically.</div>}
            </div>
          )}

          {sidebarTab === "graph" && (
            <div className="sidebar-content graph-panel">
              <div className="panel-section-heading">LOCAL KNOWLEDGE MAP</div>
              <div className="mini-graph">
                <svg viewBox="0 0 220 190" aria-hidden="true">
                  {graphLayout.edges.map((edge, index) => <path key={`${edge.source}-${edge.target}-${index}`} d={`M ${edge.sourceNode.x} ${edge.sourceNode.y} L ${edge.targetNode.x} ${edge.targetNode.y}`} />)}
                </svg>
                {graphLayout.nodes.map((node) => <button key={node.id} className={`graph-node ${node.id === selectedId ? "node-center" : ""}`} type="button" style={{ left: `${(node.x / 220) * 100}%`, top: `${(node.y / 190) * 100}%`, transform: "translate(-50%, -50%)" }} onClick={() => openNote(node.id)} title={node.title}>{node.title.replace(/\.md$/i, "")}</button>)}
              </div>
              <p className="graph-caption">{vaultGraph.nodes.length} notes · {vaultGraph.edges.length} resolved links. Select a node to open it.</p>
            </div>
          )}
        </aside>

        <main className="workspace-main">
          {sidebarTab === "pentest" ? <PentestWorkspace /> : <>
          <div className="tab-strip">
            <div className="tabs-scroll">
              {tabNotes.map((note) => (
                <div className={`workspace-tab ${note.id === selectedId ? "is-active" : ""}`} key={note.id} draggable onDragStart={(event) => event.dataTransfer.setData("text/plain", note.id)} onContextMenu={(event) => openContextMenu(event, note.id)}>
                  <button type="button" className="tab-select" onClick={() => openNote(note.id)}>
                    <Icon name="fileText" size={13} />
                    <span>{note.title}</span>
                  </button>
                  <button type="button" className="tab-close" aria-label={`Close ${note.title}`} onClick={() => closeTab(note.id)}><Icon name="x" size={12} /></button>
                </div>
              ))}
              <button className="tab-add" type="button" title="New note" onClick={() => createNote()}><Icon name="plus" size={15} /></button>
            </div>
            <div className="tab-tools">
              <ToolbarButton label={leftOpen ? "Hide left sidebar" : "Show left sidebar"} icon={leftOpen ? "panelLeftClose" : "panelLeft"} onClick={() => setLeftOpen((value) => !value)} />
              <ToolbarButton label={splitMode ? "Close split pane" : "Split right"} icon="split" active={splitMode} onClick={() => { setSplitMode((value) => !value); setSecondaryId(null); }} />
              <ToolbarButton label={rightOpen ? "Hide right sidebar" : "Show right sidebar"} icon={rightOpen ? "panelRightClose" : "panelRight"} onClick={() => setRightOpen((value) => !value)} />
              <ToolbarButton label="More note actions" icon="more" onClick={(event) => openContextMenu(event, selectedId)} />
            </div>
          </div>

          {selectedNote ? (
            <div className={`document-workspace ${splitMode ? "has-split" : ""}`}>
              <section className="document-pane">
                <div className="document-toolbar">
                  <div className="document-breadcrumb">
                    <span>{selectedNote.folderPath.replace(/ \/ /g, "  ›  ")}</span>
                    <Icon name="chevronRight" size={12} />
                    <strong>{selectedNote.title}</strong>
                  </div>
                  <div className="document-actions">
                    <span className={`document-updated save-status-${saveStatus}`}><Icon name={saveStatus === "saved" ? "check" : saveStatus === "saving" || saveStatus === "connecting" ? "clock" : "alert"} size={12} /> {saveStatus === "saved" ? (storageMode === "d1" ? "Synced to D1" : "Saved locally") : saveStatus === "saving" ? "Saving…" : saveStatus === "connecting" ? "Connecting…" : saveStatus === "conflict" ? "Conflict" : saveStatus === "unavailable" ? "Storage unavailable" : "Local changes retained"}</span>
                    <button type="button" className={`mode-button ${editing ? "active" : ""}`} onClick={() => setEditing(true)}><Icon name="edit" size={13} /> Edit</button>
                    <button type="button" className={`mode-button ${!editing ? "active" : ""}`} onClick={() => setEditing(false)}><Icon name="eye" size={13} /> Read</button>
                  </div>
                </div>

                {editing ? (
                  <div className="editor-input-wrap">
                    <Suspense fallback={<div className="editor-loading">Loading Markdown editor…</div>}>
                      <MarkdownEditor
                        value={selectedNote.content}
                        onChange={updateSelectedContent}
                        theme={themeMode}
                      />
                    </Suspense>
                  </div>
                ) : (
                  <div className="document-scroll">
                    <article className="document-content">
                      <div className="document-meta-line"><span className="meta-dot" /> MARKDOWN NOTE <span className="meta-divider">/</span> {selectedNote.folderPath.toUpperCase()}</div>
                      <MarkdownView source={selectedNote.content} onInternalLink={openLinkedNote} />
                      <footer className="document-end">
                        <span>— End of note —</span>
                      </footer>
                    </article>
                  </div>
                )}
              </section>

              {splitMode && (
                <section
                  className="split-pane"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData("text/plain"); if (notes.some((note) => note.id === id)) setSecondaryId(id); }}
                >
                  {secondaryNote ? (
                    <>
                      <div className="split-pane-header">
                        <span><Icon name="fileText" size={13} /> {secondaryNote.title}</span>
                        <button type="button" className="subtle-button" aria-label="Clear split note" onClick={() => setSecondaryId(null)}><Icon name="x" size={13} /></button>
                      </div>
                      <div className="document-scroll split-document"><article className="document-content split-content"><MarkdownView source={secondaryNote.content} onInternalLink={openLinkedNote} /></article></div>
                    </>
                  ) : (
                    <div className="split-empty"><Icon name="split" size={23} /><strong>Second pane</strong><span>Drag a note tab here to open it alongside this note.</span></div>
                  )}
                </section>
              )}
            </div>
          ) : (
            <div className="empty-workspace">
              <Icon name="fileText" size={30} />
              <strong>No note selected</strong>
              <button type="button" onClick={() => createNote()}>Create a note</button>
            </div>
          )}
          </>}
        </main>

        <aside className="right-sidebar" aria-label="Note information">
          <div className="right-sidebar-header">
            <span>NOTE TOOLS</span>
            <ToolbarButton label="Close right sidebar" icon="panelRightClose" onClick={() => setRightOpen(false)} />
          </div>
          <div className="right-tabs">
            <button type="button" className={rightTab === "outline" ? "active" : ""} onClick={() => setRightTab("outline")}>Outline</button>
            <button type="button" className={rightTab === "backlinks" ? "active" : ""} onClick={() => setRightTab("backlinks")}>Links</button>
            <button type="button" className={rightTab === "properties" ? "active" : ""} onClick={() => setRightTab("properties")}>Properties</button>
            <button type="button" className={rightTab === "evidence" ? "active" : ""} onClick={() => setRightTab("evidence")}>Evidence</button>
          </div>

          {rightTab === "outline" && (
            <div className="right-panel-content">
              <div className="panel-section-heading">HEADINGS IN THIS NOTE</div>
              {headings.map((heading, index) => (
                <button className="outline-row" type="button" key={`${heading}-${index}`} onClick={() => document.getElementById(`heading-${index}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                  <span className="outline-marker" />{heading}
                </button>
              ))}
              {headings.length === 0 && <div className="panel-empty">Headings will appear here.</div>}
            </div>
          )}

          {rightTab === "backlinks" && (
            <div className="right-panel-content">
              <div className="panel-section-heading">LINKED MENTIONS</div>
              <div className="link-group-title">BACKLINKS · {noteLinks.backlinks.length}</div>
              {noteLinks.backlinks.map((link, index) => link.id && <button className="backlink-row" type="button" key={`${link.id}-${index}`} onClick={() => openNote(link.id!)}><Icon name="arrowUpRight" size={13} /><span>{link.title}</span><small>{link.occurrences > 1 ? `×${link.occurrences}` : ""}</small></button>)}
              {noteLinks.backlinks.length === 0 && <div className="panel-empty">No notes link to this one yet.</div>}
              <div className="link-group-title">OUTGOING LINKS · {noteLinks.outgoing.length}</div>
              {noteLinks.outgoing.map((link, index) => link.id ? <button className="backlink-row" type="button" key={`${link.id}-${index}`} onClick={() => openNote(link.id!)}><Icon name="link" size={13} /><span>{link.title}</span></button> : <div className="unresolved-link" key={`${link.targetKey}-${index}`}><Icon name="link" size={13} /><span>{link.linkText}</span><small>Unresolved</small></div>)}
              {noteLinks.outgoing.length === 0 && <div className="panel-empty">This note has no internal links.</div>}
            </div>
          )}

          {rightTab === "properties" && selectedNote && (
            <div className="right-panel-content properties-panel">
              <div className="panel-section-heading">NOTE PROPERTIES</div>
              <div className="property-row"><span>Type</span><strong>Markdown</strong></div>
              <div className="property-row"><span>Folder</span><strong>{selectedNote.folderPath}</strong></div>
              <div className="property-row"><span>Words</span><strong>{countWords(selectedNote.content).toLocaleString()}</strong></div>
              <div className="property-row"><span>Tags</span><strong>{selectedNoteTags.length ? selectedNoteTags.map((tag) => `#${tag}`).join(" ") : "None"}</strong></div>
              <div className="property-row"><span>Outgoing links</span><strong>{noteLinks.outgoing.length}</strong></div>
              <div className="property-row"><span>Backlinks</span><strong>{noteLinks.backlinks.length}</strong></div>
              <div className="property-row"><span>Updated</span><strong>{new Date(selectedNote.updatedAt).toLocaleDateString()}</strong></div>
              <button type="button" className="property-action" onClick={() => toggleBookmark(selectedNote.id)}>
                <Icon name="star" size={13} /> {bookmarks.includes(selectedNote.id) ? "Remove bookmark" : "Add bookmark"}
              </button>
            </div>
          )}
          {rightTab === "evidence" && selectedNote && (
            <div className="right-panel-content evidence-panel">
              <div className="panel-section-heading">PENTEST WORKSPACE</div>
              {storageMode !== "d1" ? (
                <div className="evidence-unavailable"><Icon name="lock" size={15} /> Evidence storage requires the authenticated D1 and R2 backend.</div>
              ) : (
                <>
                  <div className="evidence-section-heading">
                    <span>ENGAGEMENT</span>
                    <button type="button" className="evidence-icon-action" title="New engagement" onClick={() => void addEngagement()} disabled={evidenceBusy}><Icon name="plus" size={13} /></button>
                  </div>
                  <select className="evidence-select" value={activeEngagementId} onChange={(event) => setActiveEngagementId(event.target.value)}>
                    <option value="">No engagement selected</option>
                    {engagements.map((engagement) => <option key={engagement.id} value={engagement.id}>{engagement.name} · {engagement.status}</option>)}
                  </select>

                  <div className="evidence-section-heading">
                    <span>FINDINGS · {findings.length}</span>
                    <button type="button" className="evidence-icon-action" title="New finding" onClick={() => void addFinding()} disabled={evidenceBusy}><Icon name="plus" size={13} /></button>
                  </div>
                  {findings.map((finding) => (
                    <div className={selectedFindingId === finding.id ? "finding-card is-selected" : "finding-card"} key={finding.id}>
                      <button type="button" className="finding-card-select" onClick={() => setSelectedFindingId((current) => current === finding.id ? null : finding.id)}>
                        <span className={`severity-dot severity-${finding.severity}`} />
                        <span className="finding-card-copy"><strong>{finding.title}</strong><small>{finding.target || "Target not set"}</small></span>
                        <small className="finding-evidence-count">{finding.evidenceCount} files</small>
                      </button>
                      <div className="finding-card-footer">
                        <span className={`severity-label severity-text-${finding.severity}`}>{finding.severity}</span>
                        <select aria-label={`Status for ${finding.title}`} value={finding.status} onChange={(event) => void changeFindingStatus(finding.id, event.target.value as PentestFinding["status"])}>
                          <option value="open">Open</option>
                          <option value="confirmed">Confirmed</option>
                          <option value="remediation">Remediation</option>
                          <option value="resolved">Resolved</option>
                          <option value="false_positive">False positive</option>
                        </select>
                      </div>
                    </div>
                  ))}
                  {findings.length === 0 && <div className="panel-empty">No findings are linked to this note. Create a finding to begin documenting an issue.</div>}

                  <div className="evidence-section-heading evidence-files-heading">
                    <span>EVIDENCE · {evidenceRecords.length}</span>
                    <button type="button" className="evidence-upload-button" onClick={() => evidenceFileInputRef.current?.click()} disabled={evidenceBusy}><Icon name="plus" size={12} /> Attach file</button>
                  </div>
                  <input
                    ref={evidenceFileInputRef}
                    className="evidence-file-input"
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.log,.md,.csv,.json,.xml,.har,.pcap,.pcapng,.zip"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void attachEvidenceFile(file);
                    }}
                  />
                  {evidenceRecords.map((record) => (
                    <article className="evidence-record-card" key={record.id}>
                      <div className="evidence-record-top">
                        <div><strong>{record.title}</strong><small>{record.evidenceType.replace(/-/g, " ")} · {new Date(record.createdAt).toLocaleDateString()}</small></div>
                        <button type="button" className="evidence-icon-action danger" title="Delete evidence entry" onClick={() => void removeEvidenceRecord(record.id)} disabled={evidenceBusy}><Icon name="trash" size={12} /></button>
                      </div>
                      {record.description && <p>{record.description}</p>}
                      {record.findingId && <small className="evidence-linked-finding">Linked to {findings.find((finding) => finding.id === record.findingId)?.title ?? "finding"}</small>}
                      <div className="evidence-attachment-list">
                        {record.attachments.map((attachment) => (
                          <div className="evidence-attachment" key={attachment.id}>
                            <Icon name="file" size={13} />
                            <div className="evidence-attachment-copy"><strong>{attachment.filename}</strong><small>{(attachment.sizeBytes / 1024).toFixed(1)} KB · SHA-256 {attachment.sha256.slice(0, 12)}…</small></div>
                            <button type="button" title="Download file" onClick={() => window.open(evidenceDownloadUrl(attachment.id), "_blank", "noopener,noreferrer")}><Icon name="download" size={12} /></button>
                            <button type="button" title="Delete file" onClick={() => void removeEvidenceAttachment(attachment.id)} disabled={evidenceBusy}><Icon name="trash" size={12} /></button>
                          </div>
                        ))}
                        {record.attachments.length === 0 && <small className="evidence-no-files">No files attached.</small>}
                      </div>
                    </article>
                  ))}
                  {evidenceRecords.length === 0 && <div className="panel-empty">Attach screenshots, request/response captures, logs or reports to this note. Select a finding above to link the new evidence to it.</div>}
                  <div className="evidence-policy-note"><Icon name="shield" size={13} /> Private R2 storage · 25 MiB per file · SHA-256 integrity digest</div>
                </>
              )}
            </div>
          )}
        </aside>

        {mobilePanel && <button className="mobile-panel-backdrop" aria-label="Close navigation panel" type="button" onClick={() => setMobilePanel(false)} />}
      </div>

      <footer className="statusbar">
        <div className="status-left"><span className={`status-indicator ${storageMode === "d1" ? "is-cloud" : storageMode === "unavailable" ? "is-warning" : ""}`} /> <span>Personal vault</span><span className="status-separator">·</span><span>{storageMode === "d1" ? "Cloudflare D1" : storageMode === "local" ? "Browser cache" : storageMode === "connecting" ? "Connecting to storage" : "Storage unavailable"}</span></div>
        <div className="status-right">
          {selectedNote && <span>{countWords(selectedNote.content).toLocaleString()} words</span>}
          <span>Markdown</span>
          <span>UTF-8</span>
          <span>100%</span>
        </div>
      </footer>

      {notice && <div className="toast-message" role="status">{notice}</div>}

      {recoveryOpen && (
        <div className="modal-backdrop recovery-backdrop" role="presentation">
          <section className="recovery-dialog" role="dialog" aria-modal="true" aria-labelledby="recovery-title">
            <div className="recovery-eyebrow"><Icon name="shield" size={14} /> SYNC SAFETY</div>
            <h2 id="recovery-title">Resolve local and server versions</h2>
            <p>The browser cache and D1 contain different note versions. Automatic synchronization is paused so neither copy is overwritten.</p>
            <div className="recovery-counts">
              <div><strong>{recoveryLocal.length}</strong><span>Local snapshot notes</span></div>
              <div><strong>{recoveryRemote.length}</strong><span>Server snapshot notes</span></div>
              <div><strong>{recoveryLocal.filter((note) => {
                const server = recoveryRemote.find((item) => item.id === note.id);
                return !server || noteSignature(note) !== noteSignature(server);
              }).length}</strong><span>Conflicting local notes</span></div>
            </div>
            <div className="recovery-preview">
              {recoveryLocal.filter((note) => {
                const server = recoveryRemote.find((item) => item.id === note.id);
                return !server || noteSignature(note) !== noteSignature(server);
              }).slice(0, 6).map((note) => {
                const server = recoveryRemote.find((item) => item.id === note.id);
                return <article key={note.id}><strong>{note.title}</strong><small>{note.folderPath || "Vault root"} · {server ? "Different server version exists" : "Local-only note"}</small></article>;
              })}
            </div>
            <div className="recovery-actions">
              <button type="button" className="recovery-primary" disabled={recoveryBusy} onClick={() => void resolveRecovery("both")}>Keep both copies</button>
              <button type="button" disabled={recoveryBusy} onClick={() => void resolveRecovery("local")}>Keep local versions</button>
              <button type="button" disabled={recoveryBusy} onClick={() => void resolveRecovery("remote")}>Keep server versions</button>
            </div>
            <small className="recovery-footnote">{recoveryBusy ? "Applying your choice and rebuilding the sync baseline…" : "Your snapshots remain in this browser until a choice completes successfully. Do not clear site data while this screen is open."}</small>
          </section>
        </div>
      )}

      {commandOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCommandOpen(false); }}>
          <section className="command-dialog" role="dialog" aria-modal="true" aria-label="Command palette">
            <div className="command-search"><Icon name="command" size={17} /><input ref={commandInputRef} value={commandQuery} onChange={(event) => setCommandQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && filteredCommands[0]) filteredCommands[0].action(); }} placeholder="Type a command…" /><kbd>ESC</kbd></div>
            <div className="command-results">
              {filteredCommands.map((item) => <button type="button" className="command-item" key={item.label} onClick={item.action}><Icon name={item.icon} size={15} /><span>{item.label}</span>{item.hint && <kbd>{item.hint}</kbd>}</button>)}
              {filteredCommands.length === 0 && <div className="panel-empty">No matching commands.</div>}
            </div>
            <div className="command-footer"><span>WORKSPACE COMMANDS</span><span><Icon name="keyboard" size={12} /> Keyboard navigation supported</span></div>
          </section>
        </div>
      )}

      {settingsOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false); }}>
          <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
            <header className="settings-header"><div><span className="settings-eyebrow">WORKSPACE PREFERENCES</span><h2 id="settings-title">Settings</h2></div><button type="button" className="icon-button" aria-label="Close settings" onClick={() => setSettingsOpen(false)}><Icon name="x" /></button></header>
            <div className="settings-body">
              <div className="settings-nav"><span className="settings-nav-active"><Icon name="sun" size={14} /> Appearance</span><span><Icon name="edit" size={14} /> Editor</span><span><Icon name="files" size={14} /> Files & Links</span><span><Icon name="keyboard" size={14} /> Hotkeys</span></div>
              <div className="settings-content">
                <h3>Appearance</h3>
                <p>Adjust the look of this workspace. Preferences are stored in this browser.</p>
                <div className="settings-field"><div><strong>Color scheme</strong><small>Choose a light or dark workspace.</small></div><div className="segmented-control"><button type="button" className={themeMode === "dark" ? "selected" : ""} onClick={() => setThemeMode("dark")}><Icon name="moon" size={13} /> Dark</button><button type="button" className={themeMode === "light" ? "selected" : ""} onClick={() => setThemeMode("light")}><Icon name="sun" size={13} /> Light</button></div></div>
                <div className="settings-field"><div><strong>Accent color</strong><small>Used for active controls and highlights.</small></div><div className="accent-choices">{accentChoices.map((choice) => <button type="button" key={choice.value} title={choice.name} aria-label={choice.name} className={accent === choice.value ? "selected" : ""} style={{ "--choice": choice.value } as CSSProperties} onClick={() => setAccent(choice.value)} />)}</div></div>
                <div className="settings-note"><Icon name="lock" size={14} /><span>Single-owner workspace. No account, team, or organization settings are provided.</span></div>
              </div>
            </div>
          </section>
        </div>
      )}

      {contextMenu && (
        <div className="context-dismiss" onMouseDown={() => setContextMenu(null)}>
          <div className="context-menu" role="menu" style={{ left: contextMenu.x, top: contextMenu.y }} onMouseDown={(event) => event.stopPropagation()}>
            {contextMenu.noteId ? (
              <>
                <button type="button" role="menuitem" onClick={() => { openNote(contextMenu.noteId!); setContextMenu(null); }}><Icon name="file" /> Open note</button>
                <button type="button" role="menuitem" onClick={() => renameNote(contextMenu.noteId!)}><Icon name="edit" /> Rename</button>
                <button type="button" role="menuitem" onClick={() => duplicateNote(contextMenu.noteId!)}><Icon name="copy" /> Duplicate</button>
                <button type="button" role="menuitem" onClick={() => toggleBookmark(contextMenu.noteId!)}><Icon name="star" /> {bookmarks.includes(contextMenu.noteId) ? "Remove bookmark" : "Add bookmark"}</button>
                <div className="context-separator" />
                <button type="button" role="menuitem" className="danger-item" onClick={() => deleteNote(contextMenu.noteId!)}><Icon name="trash" /> Delete note</button>
              </>
            ) : contextMenu.folderPath ? (
              <>
                <button type="button" role="menuitem" onClick={() => { createNote(contextMenu.folderPath!); setContextMenu(null); }}><Icon name="filePlus" /> New note here</button>
                <button type="button" role="menuitem" onClick={() => { createFolder(contextMenu.folderPath!); setContextMenu(null); }}><Icon name="folder" /> New subfolder</button>
                <button type="button" role="menuitem" onClick={() => renameFolder(contextMenu.folderPath!)}><Icon name="edit" /> Rename folder</button>
                <div className="context-separator" />
                <button type="button" role="menuitem" className="danger-item" onClick={() => removeFolder(contextMenu.folderPath!)}><Icon name="trash" /> Delete empty folder</button>
              </>
            ) : (
              <>
                <button type="button" role="menuitem" onClick={() => { createNote(); setContextMenu(null); }}><Icon name="filePlus" /> New note</button>
                <button type="button" role="menuitem" onClick={() => { createFolder(); setContextMenu(null); }}><Icon name="folder" /> New folder</button>
                <button type="button" role="menuitem" onClick={openSettings}><Icon name="settings" /> Settings</button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
