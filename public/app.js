// public/app.js
//
// Vanilla-JS frontend. No build step, no framework -- just fetch() calls
// against the Express API and a Quill editor instance. Kept in one file
// since the app is small; see ARCHITECTURE.md for why.

const state = {
  user: null,
  users: [],
  owned: [],
  shared: [],
  activeTab: "owned",
  activeDocId: null,
  activeAccess: null, // 'owner' | 'editor' | 'viewer'
  quill: null,
  cursorsModule: null,
  saveTimer: null,
  presenceInterval: null,
  selectionHeartbeatTimer: null,
  historyVersions: [],
  comments: [],
  pendingCommentQuote: "",
};

// Stable-ish color per user id, used for both presence chips and cursor flags.
const PRESENCE_COLORS = ["#e35b5b", "#2fa88e", "#f2a93b", "#8a5cf6", "#2b8ae0", "#e0668f"];
function colorForUser(userId) {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return PRESENCE_COLORS[hash % PRESENCE_COLORS.length];
}

const el = (id) => document.getElementById(id);

// ---------- tiny fetch wrapper ----------

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    // no body
  }
  if (!res.ok) {
    const message = data?.error || `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(message) {
  const t = el("toast");
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, 2600);
}

// ---------- boot ----------

async function boot() {
  try {
    const { user } = await api("/api/auth/me");
    state.user = user;
    await enterApp();
  } catch {
    await showLogin();
  }
}

async function showLogin() {
  el("login-screen").hidden = false;
  el("app-screen").hidden = true;
  const { users } = await api("/api/users");
  const container = el("login-users");
  container.innerHTML = "";
  users.forEach((u) => {
    const btn = document.createElement("button");
    btn.className = "login-user-btn";
    btn.innerHTML = `Continue as <strong>${escapeHtml(u.name)}</strong><span class="email">${escapeHtml(u.email)}</span>`;
    btn.addEventListener("click", () => login(u.id));
    container.appendChild(btn);
  });
}

async function login(userId) {
  const { user } = await api("/api/auth/login", { method: "POST", body: { userId } });
  state.user = user;
  await enterApp();
}

async function logout() {
  stopPresencePolling();
  await api("/api/auth/logout", { method: "POST" });
  state.user = null;
  state.activeDocId = null;
  el("doc-view").hidden = true;
  el("empty-state").hidden = false;
  await showLogin();
}

async function enterApp() {
  el("login-screen").hidden = true;
  el("app-screen").hidden = false;
  el("current-user-name").textContent = state.user.name;
  const { users } = await api("/api/users");
  state.users = users;
  await loadDocs();
}

// ---------- document list ----------

async function loadDocs() {
  const { owned, shared } = await api("/api/documents");
  state.owned = owned;
  state.shared = shared;
  renderDocList();
}

function renderDocList() {
  renderList(el("doc-list-owned"), state.owned, "owner");
  renderList(el("doc-list-shared"), state.shared, null);
}

function renderList(container, docs, forcedRelationLabel) {
  container.innerHTML = "";
  if (docs.length === 0) {
    container.innerHTML = `<div class="doc-list-empty">Nothing here yet.</div>`;
    return;
  }
  docs
    .slice()
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
    .forEach((d) => {
      const item = document.createElement("div");
      item.className = "doc-item" + (d.id === state.activeDocId ? " active" : "");
      const relation = forcedRelationLabel || d.relation;
      item.innerHTML = `<span class="doc-title">${escapeHtml(d.title)}</span><span class="relation-chip">${relation}</span>`;
      item.addEventListener("click", () => openDoc(d.id));
      container.appendChild(item);
    });
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  el("doc-list-owned").hidden = tab !== "owned";
  el("doc-list-shared").hidden = tab !== "shared";
}

// ---------- editor ----------

function ensureQuill() {
  if (state.quill) return state.quill;
  if (typeof Quill === "undefined") {
    toast("The editor library didn't load (check your internet connection) — try refreshing the page.");
    throw new Error("Quill failed to load");
  }
  // quill-cursors renders other users' live cursor positions. It's an
  // optional enhancement: if the CDN script didn't load, the editor still
  // works fine, it just won't show collaborator cursors (same
  // graceful-degradation approach as the Quill guard above).
  const cursorsAvailable = typeof QuillCursors !== "undefined";
  if (cursorsAvailable) {
    Quill.register("modules/cursors", QuillCursors);
  }
  state.quill = new Quill("#quill-editor", {
    theme: "snow",
    modules: {
      toolbar: {
        container: [
          [{ header: [1, 2, 3, false] }],
          ["bold", "italic", "underline", "strike"],
          [{ list: "ordered" }, { list: "bullet" }],
          ["blockquote", "code-block", "link"],
          ["clean"],
        ],
      },
      ...(cursorsAvailable ? { cursors: { transformOnTextChange: true } } : {}),
    },
  });
  state.cursorsModule = cursorsAvailable ? state.quill.getModule("cursors") : null;

  state.quill.on("text-change", (_delta, _old, source) => {
    if (source !== "user") return;
    if (state.activeAccess === "viewer") return;
    scheduleSave();
  });
  // Echo cursor/selection position to other collaborators promptly (not
  // just on the slower heartbeat interval) so cursor movement feels live.
  state.quill.on("selection-change", (_range, _oldRange, source) => {
    if (source !== "user") return;
    clearTimeout(state.selectionHeartbeatTimer);
    state.selectionHeartbeatTimer = setTimeout(sendPresenceHeartbeat, 300);
  });
  return state.quill;
}

async function openDoc(id) {
  stopPresencePolling(); // leaving whatever doc was open before, if any
  const { document: doc, access } = await api(`/api/documents/${id}`);
  state.activeDocId = doc.id;
  state.activeAccess = access;

  el("empty-state").hidden = true;
  el("doc-view").hidden = false;

  el("title-input").value = doc.title;
  el("title-input").disabled = access === "viewer";
  el("access-badge").textContent = access;
  el("share-btn").hidden = access !== "owner";
  el("save-status").textContent = "";

  const quill = ensureQuill();
  if (state.cursorsModule) {
    try { state.cursorsModule.clearCursors(); } catch { /* no-op */ }
  }
  quill.setContents([]); // clear before loading new content to avoid a flash of old content
  quill.clipboard.dangerouslyPasteHTML(doc.contentHtml || "");
  quill.enable(access !== "viewer");

  startPresencePolling();
  renderDocList();
}

function scheduleSave() {
  el("save-status").textContent = "Saving...";
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveActiveDoc, 600);
}

async function saveActiveDoc() {
  if (!state.activeDocId || state.activeAccess === "viewer") return;
  const contentHtml = state.quill.root.innerHTML;
  try {
    await api(`/api/documents/${state.activeDocId}`, { method: "PATCH", body: { contentHtml } });
    el("save-status").textContent = "Saved";
    // Keep sidebar ordering (by updatedAt) fresh without a full reload.
    await loadDocs();
  } catch (err) {
    el("save-status").textContent = "Save failed";
    toast(err.message);
  }
}

let titleSaveTimer = null;
function scheduleTitleSave() {
  el("save-status").textContent = "Saving...";
  clearTimeout(titleSaveTimer);
  titleSaveTimer = setTimeout(async () => {
    const title = el("title-input").value;
    try {
      await api(`/api/documents/${state.activeDocId}`, { method: "PATCH", body: { title } });
      el("save-status").textContent = "Saved";
      await loadDocs();
    } catch (err) {
      el("save-status").textContent = "Save failed";
      toast(err.message);
    }
  }, 500);
}

async function createNewDoc() {
  const { document: doc } = await api("/api/documents", { method: "POST", body: { title: "Untitled document" } });
  await loadDocs();
  switchTab("owned");
  await openDoc(doc.id);
  el("title-input").focus();
  el("title-input").select();
}

async function importFile(file) {
  const formData = new FormData();
  formData.append("file", file);
  try {
    const res = await fetch("/api/import", { method: "POST", body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Import failed.");
    await loadDocs();
    switchTab("owned");
    await openDoc(data.document.id);
    toast(`Imported "${file.name}"`);
  } catch (err) {
    toast(err.message);
  }
}

// ---------- share modal ----------

async function openShareModal() {
  if (!state.activeDocId) return;
  const { shares } = await api(`/api/documents/${state.activeDocId}/shares`);
  const doc = state.owned.find((d) => d.id === state.activeDocId);

  el("share-doc-title").textContent = doc ? doc.title : "";
  el("share-owner-name").textContent = state.user.name;

  const rows = el("share-rows");
  rows.innerHTML = "";
  state.users
    .filter((u) => u.id !== state.user.id)
    .forEach((u) => {
      const existing = shares.find((s) => s.userId === u.id);
      const row = document.createElement("div");
      row.className = "share-row";
      row.innerHTML = `
        <span class="person">${escapeHtml(u.name)}<span class="email">${escapeHtml(u.email)}</span></span>
        <select>
          <option value="none">No access</option>
          <option value="viewer">Viewer</option>
          <option value="editor">Editor</option>
        </select>
      `;
      const select = row.querySelector("select");
      select.value = existing ? existing.role : "none";
      select.addEventListener("change", async () => {
        try {
          if (select.value === "none") {
            await api(`/api/documents/${state.activeDocId}/shares/${u.id}`, { method: "DELETE" });
            toast(`Removed ${u.name}'s access`);
          } else {
            await api(`/api/documents/${state.activeDocId}/shares`, {
              method: "POST",
              body: { userId: u.id, role: select.value },
            });
            toast(`${u.name} can now ${select.value === "editor" ? "edit" : "view"} this document`);
          }
        } catch (err) {
          toast(err.message);
        }
      });
      rows.appendChild(row);
    });

  el("share-modal").hidden = false;
}

function escapeHtml(str) {
  const d = document.createElement("div");
  d.textContent = str;
  return d.innerHTML;
}

// ---------- presence + live cursors ----------
// Polling-based, not WebSockets (see ARCHITECTURE.md): every few seconds,
// and right after the local user moves their cursor, we post our own
// position and fetch everyone else's. This is an honest approximation of
// "real-time" -- collaborators' cursors appear within ~1-3 seconds rather
// than instantly -- in exchange for not standing up a WebSocket server.

function startPresencePolling() {
  stopPresencePolling();
  sendPresenceHeartbeat();
  state.presenceInterval = setInterval(sendPresenceHeartbeat, 3000);
}

function stopPresencePolling() {
  if (state.presenceInterval) clearInterval(state.presenceInterval);
  state.presenceInterval = null;
  clearTimeout(state.selectionHeartbeatTimer);
  el("presence-row").innerHTML = "";
  if (state.cursorsModule) {
    try { state.cursorsModule.clearCursors(); } catch { /* no-op */ }
  }
}

async function sendPresenceHeartbeat() {
  const docId = state.activeDocId;
  if (!docId) return;
  let selection = null;
  try {
    selection = state.quill ? state.quill.getSelection() : null;
  } catch {
    selection = null;
  }
  try {
    await api(`/api/documents/${docId}/presence`, {
      method: "POST",
      body: selection ? { index: selection.index, length: selection.length } : {},
    });
    if (docId !== state.activeDocId) return; // the user navigated away while this was in flight
    const { users } = await api(`/api/documents/${docId}/presence`);
    if (docId !== state.activeDocId) return;
    renderPresence(users);
  } catch {
    // Presence is best-effort -- a failed heartbeat shouldn't surface an
    // error toast and interrupt editing.
  }
}

function renderPresence(users) {
  const row = el("presence-row");
  row.innerHTML = "";
  users.forEach((u) => {
    const chip = document.createElement("span");
    chip.className = "presence-chip";
    chip.style.background = colorForUser(u.userId);
    chip.textContent = u.name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();
    chip.title = `${u.name} is here`;
    row.appendChild(chip);
  });

  if (!state.cursorsModule) return;
  const present = new Set();
  users.forEach((u) => {
    if (!u.cursor) return;
    present.add(u.userId);
    try {
      state.cursorsModule.createCursor(u.userId, u.name, colorForUser(u.userId));
      state.cursorsModule.moveCursor(u.userId, u.cursor);
    } catch {
      // A cursor can briefly point past the end of the document if the
      // other user's selection and our own edit race each other; skip it.
    }
  });
  try {
    state.cursorsModule.cursors().forEach((c) => {
      if (!present.has(c.id)) state.cursorsModule.removeCursor(c.id);
    });
  } catch { /* no-op */ }
}

// ---------- version history ----------

async function openHistoryModal() {
  if (!state.activeDocId) return;
  const { versions } = await api(`/api/documents/${state.activeDocId}/versions`);
  state.historyVersions = versions;
  renderHistoryList(versions);
  el("history-preview-content").innerHTML = versions.length
    ? `<p class="muted">Select a version on the left to preview it.</p>`
    : `<p class="muted">No earlier versions yet — a version is saved automatically each time you save a change.</p>`;
  el("history-restore-btn").hidden = true;
  el("history-modal").hidden = false;
}

function renderHistoryList(versions) {
  const list = el("history-list");
  list.innerHTML = "";
  if (versions.length === 0) {
    list.innerHTML = `<div class="history-list-empty">No versions yet.</div>`;
    return;
  }
  versions.forEach((v) => {
    const item = document.createElement("div");
    item.className = "history-item";
    item.innerHTML = `<div class="history-item-title">${escapeHtml(v.title)}</div><div class="history-item-time">${new Date(v.savedAt).toLocaleString()}</div>`;
    item.addEventListener("click", () => previewVersion(v.id));
    list.appendChild(item);
  });
}

async function previewVersion(versionId) {
  const { version } = await api(`/api/documents/${state.activeDocId}/versions/${versionId}`);
  el("history-preview-content").innerHTML = version.contentHtml || `<p class="muted">(empty)</p>`;
  const restoreBtn = el("history-restore-btn");
  restoreBtn.hidden = state.activeAccess === "viewer";
  restoreBtn.onclick = () => restoreVersion(versionId);
}

async function restoreVersion(versionId) {
  try {
    await api(`/api/documents/${state.activeDocId}/versions/${versionId}/restore`, { method: "POST" });
    toast("Version restored — your previous content was saved as a version too.");
    el("history-modal").hidden = true;
    await openDoc(state.activeDocId);
  } catch (err) {
    toast(err.message);
  }
}

// ---------- comments ----------
// Comments quote the selected text as context rather than anchoring to an
// exact character offset -- see ARCHITECTURE.md for why.

function openCommentsModal() {
  if (!state.activeDocId) return;
  let selection = null;
  try {
    selection = state.quill ? state.quill.getSelection() : null;
  } catch {
    selection = null;
  }
  if (selection && selection.length > 0) {
    state.pendingCommentQuote = state.quill.getText(selection.index, selection.length).trim();
  } else {
    state.pendingCommentQuote = "";
  }
  const preview = el("comment-quote-preview");
  if (state.pendingCommentQuote) {
    preview.hidden = false;
    preview.textContent = `"${state.pendingCommentQuote}"`;
  } else {
    preview.hidden = true;
  }
  el("comment-text-input").value = "";
  el("comments-modal").hidden = false;
  loadComments();
}

async function loadComments() {
  if (!state.activeDocId) return;
  const { comments } = await api(`/api/documents/${state.activeDocId}/comments`);
  state.comments = comments;
  renderComments(comments);
}

function renderComments(comments) {
  const list = el("comments-list");
  list.innerHTML = "";
  if (comments.length === 0) {
    list.innerHTML = `<div class="doc-list-empty">No comments yet.</div>`;
    return;
  }
  comments
    .slice()
    .reverse() // newest first
    .forEach((c) => {
      const item = document.createElement("div");
      item.className = "comment-item" + (c.resolved ? " resolved" : "");
      const canDelete = c.userId === state.user.id || state.activeAccess === "owner";
      item.innerHTML = `
        ${c.quote ? `<div class="comment-quote-chip">&ldquo;${escapeHtml(c.quote)}&rdquo;</div>` : ""}
        <div class="comment-meta">${escapeHtml(c.authorName)} &middot; ${new Date(c.createdAt).toLocaleString()}</div>
        <div class="comment-text">${escapeHtml(c.text)}</div>
        <div class="comment-actions">
          <button class="btn btn-link comment-resolve-btn">${c.resolved ? "Reopen" : "Resolve"}</button>
          ${canDelete ? `<button class="btn btn-link comment-delete-btn">Delete</button>` : ""}
        </div>
      `;
      item.querySelector(".comment-resolve-btn").addEventListener("click", () => toggleCommentResolved(c.id, !c.resolved));
      const del = item.querySelector(".comment-delete-btn");
      if (del) del.addEventListener("click", () => deleteCommentById(c.id));
      list.appendChild(item);
    });
}

async function submitComment() {
  const text = el("comment-text-input").value.trim();
  if (!text) return;
  try {
    await api(`/api/documents/${state.activeDocId}/comments`, {
      method: "POST",
      body: { text, quote: state.pendingCommentQuote },
    });
    el("comment-text-input").value = "";
    el("comment-quote-preview").hidden = true;
    state.pendingCommentQuote = "";
    await loadComments();
  } catch (err) {
    toast(err.message);
  }
}

async function toggleCommentResolved(commentId, resolved) {
  try {
    await api(`/api/documents/${state.activeDocId}/comments/${commentId}`, {
      method: "PATCH",
      body: { resolved },
    });
    await loadComments();
  } catch (err) {
    toast(err.message);
  }
}

async function deleteCommentById(commentId) {
  try {
    await api(`/api/documents/${state.activeDocId}/comments/${commentId}`, { method: "DELETE" });
    await loadComments();
  } catch (err) {
    toast(err.message);
  }
}

// ---------- wiring ----------

window.addEventListener("DOMContentLoaded", () => {
  el("new-doc-btn").addEventListener("click", createNewDoc);
  el("logout-btn").addEventListener("click", logout);
  el("title-input").addEventListener("input", scheduleTitleSave);
  el("share-btn").addEventListener("click", openShareModal);
  el("share-close-btn").addEventListener("click", () => { el("share-modal").hidden = true; });
  el("share-modal").addEventListener("click", (e) => { if (e.target === el("share-modal")) el("share-modal").hidden = true; });

  el("history-btn").addEventListener("click", openHistoryModal);
  el("history-close-btn").addEventListener("click", () => { el("history-modal").hidden = true; });
  el("history-modal").addEventListener("click", (e) => { if (e.target === el("history-modal")) el("history-modal").hidden = true; });

  el("comments-btn").addEventListener("click", openCommentsModal);
  el("comments-close-btn").addEventListener("click", () => { el("comments-modal").hidden = true; });
  el("comments-modal").addEventListener("click", (e) => { if (e.target === el("comments-modal")) el("comments-modal").hidden = true; });
  el("comment-submit-btn").addEventListener("click", submitComment);

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  el("import-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) importFile(file);
    e.target.value = "";
  });

  boot();
});
