import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { MarkdownView } from "./MarkdownView";
import { createNote as createRemoteNote, deleteNote as deleteRemoteNote, listNotes, NotesApiError, updateNote as updateRemoteNote } from "./notes-api";
import { initialBookmarks, starterNotes, type NoteDocument } from "./starter-notes";
import "./App.css";

type SidebarTab = "files" | "search" | "bookmarks" | "graph";
type RightTab = "outline" | "backlinks" | "properties";
type ThemeMode = "dark" | "light";
type StorageMode = "connecting" | "d1" | "local" | "unavailable";
type SaveStatus = "connecting" | "saved" | "saving" | "local" | "conflict" | "error" | "unavailable";
type SyncSnapshot = { revision: number; signature: string };
type FolderNode = { name: string; path: string; notes: NoteDocument[]; children: FolderNode[] };
type ContextMenuState = { x: number; y: number; noteId?: string } | null;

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

function buildFolderTree(notes: NoteDocument[]): FolderNode[] {
  const root: FolderNode = { name: "", path: "", notes: [], children: [] };
  for (const note of notes) {
    const parts = note.folderPath.split("/").map((part) => part.trim()).filter(Boolean);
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
    cursor.notes.push(note);
  }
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
  const [storageMode, setStorageMode] = useState<StorageMode>("connecting");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("connecting");
  const [saveTrigger, setSaveTrigger] = useState(0);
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
  const [mobilePanel, setMobilePanel] = useState(false);
  const commandInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedNote = notes.find((note) => note.id === selectedId) ?? notes[0] ?? null;
  const secondaryNote = notes.find((note) => note.id === secondaryId) ?? null;
  const folders = useMemo(() => buildFolderTree(notes), [notes]);
  const visibleNotes = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!text) return notes;
    return notes.filter((note) => note.title.toLowerCase().includes(text) || note.content.toLowerCase().includes(text) || note.folderPath.toLowerCase().includes(text));
  }, [notes, query]);
  const tabNotes = openTabs.map((id) => notes.find((note) => note.id === id)).filter((note): note is NoteDocument => Boolean(note));
  const headings = selectedNote ? getHeadings(selectedNote.content) : [];

  useEffect(() => {
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(notes)); } catch { setNotice("Browser cache is full; note changes may not survive a reload."); }
  }, [notes]);

  useEffect(() => {
    let active = true;

    async function connectToD1() {
      try {
        const cached = readLocal<NoteDocument[]>(NOTES_KEY, starterNotes);
        let remote = await listNotes();

        if (remote.length === 0) {
          const seed = cached.length > 0 ? cached : starterNotes;
          for (const note of seed) {
            await createRemoteNote(note);
          }
          remote = await listNotes();
        } else {
          const remoteIds = new Set(remote.map((note) => note.id));
          const localOnly = cached.filter((note) => !remoteIds.has(note.id));
          const overlappingChanges = cached.some((localNote) => {
            const remoteNote = remote.find((candidate) => candidate.id === localNote.id);
            return remoteNote && noteSignature(localNote) !== noteSignature(remoteNote);
          });

          if (overlappingChanges) {
            try {
              localStorage.setItem(`${NOTES_KEY}.pre-d1-backup`, JSON.stringify(cached));
            } catch {
              // The remote D1 copy remains authoritative; cache backup is best-effort.
            }
          }

          for (const note of localOnly) {
            await createRemoteNote(note);
          }
          if (localOnly.length > 0) remote = await listNotes();
        }

        if (!active) return;

        syncedNotesRef.current = new Map(
          remote.map((note) => [note.id, {
            revision: note.revision,
            signature: noteSignature(note),
          }]),
        );

        setNotes(remote);
        setSelectedId((current) => remote.some((note) => note.id === current) ? current : (remote[0]?.id ?? ""));
        setOpenTabs((current) => {
          const valid = current.filter((id) => remote.some((note) => note.id === id));
          return valid.length > 0 ? valid : (remote[0] ? [remote[0].id] : []);
        });
        setStorageMode("d1");
        setSaveStatus("saved");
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
    if (storageMode !== "d1") return;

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

  function createNote() {
    const titleInput = window.prompt("New note name", "Untitled");
    if (!titleInput?.trim()) return;
    const baseTitle = titleInput.trim().replace(/\.md$/i, "");
    const id = `note-${crypto.randomUUID()}`;
    const created: NoteDocument = {
      id,
      title: `${baseTitle}.md`,
      folderPath: "00 - Inbox",
      content: `# ${baseTitle}\n\nStart writing your note here.\n`,
      updatedAt: new Date().toISOString(),
    };
    setNotes((current) => [...current, created]);
    setOpenTabs((current) => [...current, id]);
    setSelectedId(id);
    setEditing(true);
    setSidebarTab("files");
    setLeftOpen(true);
    setExpandedFolders((current) => new Set([...current, "00 - Inbox"]));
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

  function openSettings() {
    setSettingsOpen(true);
    setContextMenu(null);
    setCommandOpen(false);
  }

  const commandItems = [
    { label: "Create new note", hint: "Ctrl N", icon: "filePlus" as IconName, action: createNote },
    { label: "Search in vault", hint: "Ctrl Shift F", icon: "search" as IconName, action: () => { setSidebarTab("search"); setLeftOpen(true); setCommandOpen(false); } },
    { label: "Open bookmarks", hint: "", icon: "bookmark" as IconName, action: () => { setSidebarTab("bookmarks"); setLeftOpen(true); setCommandOpen(false); } },
    { label: "Open graph view", hint: "", icon: "graph" as IconName, action: () => { setSidebarTab("graph"); setLeftOpen(true); setCommandOpen(false); } },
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
        <button className="tree-folder-button" style={{ paddingLeft: 10 + depth * 13 }} type="button" onClick={() => toggleFolder(folder.path)}>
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
            <ToolbarButton label="Bookmarks" icon="bookmark" active={sidebarTab === "bookmarks"} onClick={() => { setSidebarTab("bookmarks"); setLeftOpen(true); setMobilePanel(true); }} />
          </div>
          <div className="ribbon-bottom">
            <ToolbarButton label="Settings" icon="settings" onClick={openSettings} />
          </div>
        </nav>

        <aside className="left-sidebar" aria-label="Navigation panel">
          <div className="sidebar-topline">
            <span>{sidebarTab === "files" ? "FILE EXPLORER" : sidebarTab === "search" ? "SEARCH" : sidebarTab === "graph" ? "GRAPH VIEW" : "BOOKMARKS"}</span>
            <div>
              {sidebarTab === "files" && <ToolbarButton label="New note" icon="filePlus" onClick={createNote} />}
              <ToolbarButton label="Collapse sidebar" icon="panelLeftClose" onClick={() => { setLeftOpen(false); setMobilePanel(false); }} />
            </div>
          </div>

          {sidebarTab === "files" && (
            <div className="sidebar-content">
              <div className="vault-heading">
                <div className="vault-heading-title"><Icon name="chevronDown" size={13} /><strong>PENTEST VAULT</strong></div>
                <button type="button" className="subtle-button" title="New note" onClick={createNote}><Icon name="plus" size={15} /></button>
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

          {sidebarTab === "graph" && (
            <div className="sidebar-content graph-panel">
              <div className="panel-section-heading">LOCAL KNOWLEDGE MAP</div>
              <div className="mini-graph">
                <svg viewBox="0 0 220 190" aria-hidden="true">
                  <path d="M110 93 53 36M110 93 173 34M110 93 51 151M110 93 174 151M53 36 173 34M51 151 174 151" />
                </svg>
                <button className="graph-node node-center" type="button" onClick={() => openNote(selectedId)}>{selectedNote?.title.replace(/\.md$/i, "") || "Current note"}</button>
                <button className="graph-node node-one" type="button" onClick={() => openNote("scope")}>Scope</button>
                <button className="graph-node node-two" type="button" onClick={() => openNote("recon")}>Recon</button>
                <button className="graph-node node-three" type="button" onClick={() => openNote("web-security")}>Web</button>
                <button className="graph-node node-four" type="button" onClick={() => openNote("report")}>Report</button>
              </div>
              <p className="graph-caption">A starter relationship preview. Full graph traversal and filtering are planned for the graph phase.</p>
            </div>
          )}
        </aside>

        <main className="workspace-main">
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
              <button className="tab-add" type="button" title="New note" onClick={createNote}><Icon name="plus" size={15} /></button>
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
              <button type="button" onClick={createNote}>Create a note</button>
            </div>
          )}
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
              {notes.filter((note) => note.id !== selectedNote?.id && note.content.toLowerCase().includes((selectedNote?.title.replace(/\.md$/i, "") || "").toLowerCase())).map((note) => (
                <button className="backlink-row" type="button" key={note.id} onClick={() => openNote(note.id)}><Icon name="link" size={13} /><span>{note.title}</span></button>
              ))}
              <div className="panel-empty">Backlink indexing will be expanded with the knowledge graph phase.</div>
            </div>
          )}

          {rightTab === "properties" && selectedNote && (
            <div className="right-panel-content properties-panel">
              <div className="panel-section-heading">NOTE PROPERTIES</div>
              <div className="property-row"><span>Type</span><strong>Markdown</strong></div>
              <div className="property-row"><span>Folder</span><strong>{selectedNote.folderPath}</strong></div>
              <div className="property-row"><span>Words</span><strong>{countWords(selectedNote.content).toLocaleString()}</strong></div>
              <div className="property-row"><span>Updated</span><strong>{new Date(selectedNote.updatedAt).toLocaleDateString()}</strong></div>
              <button type="button" className="property-action" onClick={() => toggleBookmark(selectedNote.id)}>
                <Icon name="star" size={13} /> {bookmarks.includes(selectedNote.id) ? "Remove bookmark" : "Add bookmark"}
              </button>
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
            ) : (
              <>
                <button type="button" role="menuitem" onClick={() => { createNote(); setContextMenu(null); }}><Icon name="filePlus" /> New note</button>
                <button type="button" role="menuitem" onClick={openSettings}><Icon name="settings" /> Settings</button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
