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
  saveTimer: null,
};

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
    },
  });
  state.quill.on("text-change", (_delta, _old, source) => {
    if (source !== "user") return;
    if (state.activeAccess === "viewer") return;
    scheduleSave();
  });
  return state.quill;
}

async function openDoc(id) {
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
  quill.setContents([]); // clear before loading new content to avoid a flash of old content
  quill.clipboard.dangerouslyPasteHTML(doc.contentHtml || "");
  quill.enable(access !== "viewer");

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

// ---------- wiring ----------

window.addEventListener("DOMContentLoaded", () => {
  el("new-doc-btn").addEventListener("click", createNewDoc);
  el("logout-btn").addEventListener("click", logout);
  el("title-input").addEventListener("input", scheduleTitleSave);
  el("share-btn").addEventListener("click", openShareModal);
  el("share-close-btn").addEventListener("click", () => { el("share-modal").hidden = true; });
  el("share-modal").addEventListener("click", (e) => { if (e.target === el("share-modal")) el("share-modal").hidden = true; });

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
