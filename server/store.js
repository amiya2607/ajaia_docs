// server/store.js
//
// A tiny, dependency-free, file-based data store.
//
// Why not SQLite/Postgres? For the scope of this exercise a real relational
// database is overkill and adds setup friction (native bindings, a running
// Postgres instance, connection strings). The assignment explicitly allows
// "a local file-based store if well documented" -- this is that store,
// documented here and in ARCHITECTURE.md.
//
// The whole dataset lives in one JSON file and is read into memory on boot;
// every mutation is written back to disk synchronously before the HTTP
// response is sent, so "persist after refresh" holds even across a server
// restart. This does not scale to large concurrent write volumes, which is
// an explicit, acceptable tradeoff at this scope (see ARCHITECTURE.md).
//
// createStore(filePath) returns an isolated store instance so tests can
// point at a throwaway file instead of the real data/db.json.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

function emptyData() {
  return { users: [], documents: [], shares: [] };
}

export function createStore(filePath) {
  const dir = path.dirname(filePath);

  function ensureFile() {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify(emptyData(), null, 2));
    }
  }

  ensureFile();
  let data = JSON.parse(fs.readFileSync(filePath, "utf-8"));

  function persist() {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  }

  function nowIso() {
    return new Date().toISOString();
  }

  // ---------- users ----------

  function listUsers() {
    return data.users.map((u) => ({ id: u.id, name: u.name, email: u.email }));
  }

  function getUser(id) {
    return data.users.find((u) => u.id === id) || null;
  }

  function seedUsersIfEmpty(seedUsers) {
    if (data.users.length > 0) return;
    data.users = seedUsers;
    persist();
  }

  // ---------- documents ----------

  function createDocument({ title, contentHtml, ownerId }) {
    const doc = {
      id: "doc_" + crypto.randomUUID(),
      title: title || "Untitled document",
      contentHtml: contentHtml || "",
      ownerId,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    data.documents.push(doc);
    persist();
    return doc;
  }

  function getDocument(id) {
    return data.documents.find((d) => d.id === id) || null;
  }

  function updateDocument(id, patch) {
    const doc = getDocument(id);
    if (!doc) return null;
    if (typeof patch.title === "string") doc.title = patch.title;
    if (typeof patch.contentHtml === "string") doc.contentHtml = patch.contentHtml;
    doc.updatedAt = nowIso();
    persist();
    return doc;
  }

  function deleteDocument(id) {
    const before = data.documents.length;
    data.documents = data.documents.filter((d) => d.id !== id);
    data.shares = data.shares.filter((s) => s.documentId !== id);
    persist();
    return data.documents.length < before;
  }

  function listDocumentsForUser(userId) {
    const owned = data.documents
      .filter((d) => d.ownerId === userId)
      .map((d) => ({ ...docSummary(d), relation: "owner" }));

    const sharedShares = data.shares.filter((s) => s.userId === userId);
    const shared = sharedShares
      .map((s) => {
        const d = getDocument(s.documentId);
        if (!d) return null;
        return { ...docSummary(d), relation: s.role }; // 'viewer' | 'editor'
      })
      .filter(Boolean);

    return { owned, shared };
  }

  function docSummary(d) {
    return {
      id: d.id,
      title: d.title,
      ownerId: d.ownerId,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    };
  }

  // ---------- shares ----------

  function upsertShare({ documentId, userId, role }) {
    let share = data.shares.find(
      (s) => s.documentId === documentId && s.userId === userId
    );
    if (share) {
      share.role = role;
    } else {
      share = { id: "share_" + crypto.randomUUID(), documentId, userId, role };
      data.shares.push(share);
    }
    persist();
    return share;
  }

  function removeShare(documentId, userId) {
    const before = data.shares.length;
    data.shares = data.shares.filter(
      (s) => !(s.documentId === documentId && s.userId === userId)
    );
    persist();
    return data.shares.length < before;
  }

  function listSharesForDocument(documentId) {
    return data.shares
      .filter((s) => s.documentId === documentId)
      .map((s) => {
        const u = getUser(s.userId);
        return {
          userId: s.userId,
          name: u ? u.name : "Unknown user",
          email: u ? u.email : "",
          role: s.role,
        };
      });
  }

  /**
   * Returns the caller's relation to a document:
   * 'owner' | 'editor' | 'viewer' | null (no access / doc doesn't exist)
   */
  function getAccess(documentId, userId) {
    const doc = getDocument(documentId);
    if (!doc) return null;
    if (doc.ownerId === userId) return "owner";
    const share = data.shares.find(
      (s) => s.documentId === documentId && s.userId === userId
    );
    return share ? share.role : null;
  }

  return {
    listUsers,
    getUser,
    seedUsersIfEmpty,
    createDocument,
    getDocument,
    updateDocument,
    deleteDocument,
    listDocumentsForUser,
    upsertShare,
    removeShare,
    listSharesForDocument,
    getAccess,
  };
}
