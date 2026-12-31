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
  return { users: [], documents: [], shares: [], versions: [], comments: [] };
}

// How many past versions to keep per document. Unbounded history is the
// "real" feature, but a hard cap keeps the JSON file from growing forever in
// a demo that autosaves every ~600ms of typing -- documented in
// ARCHITECTURE.md as a deliberate simplification, not an oversight.
const MAX_VERSIONS_PER_DOCUMENT = 50;

// Presence (who currently has a document open, and where their cursor is) is
// inherently ephemeral -- it says something true only "right now" -- so it
// deliberately lives outside the persisted `data` object and is never
// written to disk. It resets on server restart, which is the correct
// behavior for presence, unlike documents/shares/versions/comments.
const PRESENCE_TTL_MS = 12_000;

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
  // Migrate data files written before versions/comments existed.
  if (!Array.isArray(data.versions)) data.versions = [];
  if (!Array.isArray(data.comments)) data.comments = [];

  const presence = new Map(); // documentId -> Map(userId -> { index, length, lastSeen })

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
    // Snapshot the pre-edit state as a version whenever content actually
    // changes (a no-op save, e.g. re-saving unchanged content, does not
    // create a redundant version).
    if (typeof patch.contentHtml === "string" && patch.contentHtml !== doc.contentHtml) {
      snapshotVersion(doc);
    }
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
    data.versions = data.versions.filter((v) => v.documentId !== id);
    data.comments = data.comments.filter((c) => c.documentId !== id);
    presence.delete(id);
    persist();
    return data.documents.length < before;
  }

  // ---------- version history ----------

  function snapshotVersion(doc) {
    data.versions.push({
      id: "ver_" + crypto.randomUUID(),
      documentId: doc.id,
      title: doc.title,
      contentHtml: doc.contentHtml,
      savedAt: doc.updatedAt || nowIso(),
    });
    // Trim to the most recent MAX_VERSIONS_PER_DOCUMENT for this document only.
    const forDoc = data.versions.filter((v) => v.documentId === doc.id);
    if (forDoc.length > MAX_VERSIONS_PER_DOCUMENT) {
      const dropIds = new Set(
        forDoc.slice(0, forDoc.length - MAX_VERSIONS_PER_DOCUMENT).map((v) => v.id)
      );
      data.versions = data.versions.filter((v) => !dropIds.has(v.id));
    }
  }

  function listVersions(documentId) {
    return data.versions
      .filter((v) => v.documentId === documentId)
      .map((v) => ({ id: v.id, title: v.title, savedAt: v.savedAt }))
      .sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt));
  }

  function getVersion(documentId, versionId) {
    return data.versions.find((v) => v.id === versionId && v.documentId === documentId) || null;
  }

  function restoreVersion(documentId, versionId) {
    const doc = getDocument(documentId);
    const version = getVersion(documentId, versionId);
    if (!doc || !version) return null;
    // Keep the pre-restore state recoverable too -- restoring is never lossy.
    snapshotVersion(doc);
    doc.title = version.title;
    doc.contentHtml = version.contentHtml;
    doc.updatedAt = nowIso();
    persist();
    return doc;
  }

  // ---------- comments ----------
  // Deliberately not anchored to a precise text offset (see ARCHITECTURE.md):
  // a comment stores the quoted selection text as context, not a Delta index,
  // so it survives concurrent edits instead of drifting or throwing.

  function addComment({ documentId, userId, text, quote }) {
    const comment = {
      id: "cmt_" + crypto.randomUUID(),
      documentId,
      userId,
      text,
      quote: quote || "",
      resolved: false,
      createdAt: nowIso(),
    };
    data.comments.push(comment);
    persist();
    return comment;
  }

  function listComments(documentId) {
    return data.comments
      .filter((c) => c.documentId === documentId)
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
      .map((c) => {
        const u = getUser(c.userId);
        return { ...c, authorName: u ? u.name : "Unknown user" };
      });
  }

  function getComment(documentId, commentId) {
    return data.comments.find((c) => c.id === commentId && c.documentId === documentId) || null;
  }

  function setCommentResolved(documentId, commentId, resolved) {
    const comment = getComment(documentId, commentId);
    if (!comment) return null;
    comment.resolved = !!resolved;
    persist();
    return comment;
  }

  function deleteComment(documentId, commentId) {
    const before = data.comments.length;
    data.comments = data.comments.filter((c) => !(c.id === commentId && c.documentId === documentId));
    persist();
    return data.comments.length < before;
  }

  // ---------- presence (ephemeral, in-memory only -- see note above) ----------

  function touchPresence(documentId, userId, { index, length } = {}) {
    if (!presence.has(documentId)) presence.set(documentId, new Map());
    presence.get(documentId).set(userId, {
      index: typeof index === "number" ? index : null,
      length: typeof length === "number" ? length : 0,
      lastSeen: Date.now(),
    });
  }

  function listPresence(documentId, excludeUserId) {
    const docPresence = presence.get(documentId);
    if (!docPresence) return [];
    const now = Date.now();
    const result = [];
    for (const [userId, info] of docPresence.entries()) {
      if (now - info.lastSeen > PRESENCE_TTL_MS) {
        docPresence.delete(userId);
        continue;
      }
      if (userId === excludeUserId) continue;
      const u = getUser(userId);
      result.push({
        userId,
        name: u ? u.name : "Unknown user",
        cursor: info.index !== null ? { index: info.index, length: info.length } : null,
      });
    }
    return result;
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
    listVersions,
    getVersion,
    restoreVersion,
    addComment,
    listComments,
    getComment,
    setCommentResolved,
    deleteComment,
    touchPresence,
    listPresence,
  };
}
