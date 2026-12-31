// server/app.js
//
// Express app factory. Kept separate from index.js (which boots the real
// server) so tests can build an app wired to a throwaway store instead of
// the real data/db.json.

import express from "express";
import cookieParser from "cookie-parser";
import multer from "multer";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { importFileToDocument, UnsupportedFileTypeError } from "./importFile.js";
import sanitizeHtml from "sanitize-html";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");

const CONTENT_SANITIZE_OPTIONS = {
  allowedTags: [
    "h1", "h2", "h3", "p", "br", "strong", "em", "u", "s",
    "ul", "ol", "li", "blockquote", "code", "pre", "a", "span",
  ],
  allowedAttributes: {
    a: ["href", "target", "rel"],
    span: ["class"],
  },
  allowedSchemes: ["http", "https", "mailto"],
};

const MAX_TITLE_LENGTH = 200;
const MAX_CONTENT_LENGTH = 2_000_000; // 2MB of HTML is already a very long document

function asyncHandler(fn) {
  return (req, res, next) => fn(req, res, next).catch(next);
}

export function createApp(store) {
  const app = express();
  app.use(express.json({ limit: "3mb" }));
  app.use(cookieParser());
  app.use(express.static(PUBLIC_DIR));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  });

  // ---------- auth (mocked) ----------
  // The signed-in user is identified by a plain cookie holding a seeded
  // user id. There is no password: this is intentionally a lightweight,
  // documented simulation of auth, not a real authentication system.

  function currentUser(req) {
    const userId = req.cookies?.session;
    if (!userId) return null;
    return store.getUser(userId);
  }

  function requireAuth(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: "Not signed in." });
    req.user = user;
    next();
  }

  app.get("/api/users", (req, res) => {
    res.json({ users: store.listUsers() });
  });

  app.post("/api/auth/login", (req, res) => {
    const { userId } = req.body || {};
    const user = userId && store.getUser(userId);
    if (!user) return res.status(400).json({ error: "Unknown demo account." });
    res.cookie("session", user.id, {
      httpOnly: true,
      sameSite: "lax",
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
    res.json({ user: { id: user.id, name: user.name, email: user.email } });
  });

  app.post("/api/auth/logout", (req, res) => {
    res.clearCookie("session");
    res.json({ ok: true });
  });

  app.get("/api/auth/me", (req, res) => {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: "Not signed in." });
    res.json({ user: { id: user.id, name: user.name, email: user.email } });
  });

  // ---------- documents ----------

  app.get(
    "/api/documents",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { owned, shared } = store.listDocumentsForUser(req.user.id);
      res.json({ owned, shared });
    })
  );

  app.post(
    "/api/documents",
    requireAuth,
    asyncHandler(async (req, res) => {
      const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
      if (title.length > MAX_TITLE_LENGTH) {
        return res.status(400).json({ error: `Title must be ${MAX_TITLE_LENGTH} characters or fewer.` });
      }
      const doc = store.createDocument({
        title: title || "Untitled document",
        contentHtml: "",
        ownerId: req.user.id,
      });
      res.status(201).json({ document: doc });
    })
  );

  app.get(
    "/api/documents/:id",
    requireAuth,
    asyncHandler(async (req, res) => {
      const access = store.getAccess(req.params.id, req.user.id);
      if (!access) {
        const exists = !!store.getDocument(req.params.id);
        return res.status(exists ? 403 : 404).json({
          error: exists ? "You don't have access to this document." : "Document not found.",
        });
      }
      const doc = store.getDocument(req.params.id);
      res.json({ document: doc, access });
    })
  );

  app.patch(
    "/api/documents/:id",
    requireAuth,
    asyncHandler(async (req, res) => {
      const access = store.getAccess(req.params.id, req.user.id);
      if (!access) {
        const exists = !!store.getDocument(req.params.id);
        return res.status(exists ? 403 : 404).json({
          error: exists ? "You don't have access to this document." : "Document not found.",
        });
      }
      if (access === "viewer") {
        return res.status(403).json({ error: "You have view-only access to this document." });
      }

      const patch = {};
      if (typeof req.body?.title === "string") {
        const title = req.body.title.trim();
        if (title.length > MAX_TITLE_LENGTH) {
          return res.status(400).json({ error: `Title must be ${MAX_TITLE_LENGTH} characters or fewer.` });
        }
        patch.title = title || "Untitled document";
      }
      if (typeof req.body?.contentHtml === "string") {
        if (req.body.contentHtml.length > MAX_CONTENT_LENGTH) {
          return res.status(400).json({ error: "Document content is too large." });
        }
        patch.contentHtml = sanitizeHtml(req.body.contentHtml, CONTENT_SANITIZE_OPTIONS);
      }
      const doc = store.updateDocument(req.params.id, patch);
      res.json({ document: doc });
    })
  );

  app.delete(
    "/api/documents/:id",
    requireAuth,
    asyncHandler(async (req, res) => {
      const access = store.getAccess(req.params.id, req.user.id);
      if (access !== "owner") {
        const exists = !!store.getDocument(req.params.id);
        return res.status(exists ? 403 : 404).json({
          error: exists ? "Only the owner can delete this document." : "Document not found.",
        });
      }
      store.deleteDocument(req.params.id);
      res.json({ ok: true });
    })
  );

  // ---------- sharing ----------

  app.get(
    "/api/documents/:id/shares",
    requireAuth,
    asyncHandler(async (req, res) => {
      const access = store.getAccess(req.params.id, req.user.id);
      if (access !== "owner") {
        return res.status(403).json({ error: "Only the owner can view sharing settings." });
      }
      res.json({ shares: store.listSharesForDocument(req.params.id) });
    })
  );

  app.post(
    "/api/documents/:id/shares",
    requireAuth,
    asyncHandler(async (req, res) => {
      const access = store.getAccess(req.params.id, req.user.id);
      if (access !== "owner") {
        return res.status(403).json({ error: "Only the owner can share this document." });
      }
      const { userId, role } = req.body || {};
      if (!userId || !store.getUser(userId)) {
        return res.status(400).json({ error: "Unknown user to share with." });
      }
      if (userId === req.user.id) {
        return res.status(400).json({ error: "You already own this document." });
      }
      if (role !== "viewer" && role !== "editor") {
        return res.status(400).json({ error: "Role must be 'viewer' or 'editor'." });
      }
      const share = store.upsertShare({ documentId: req.params.id, userId, role });
      res.status(201).json({ share });
    })
  );

  app.delete(
    "/api/documents/:id/shares/:userId",
    requireAuth,
    asyncHandler(async (req, res) => {
      const access = store.getAccess(req.params.id, req.user.id);
      if (access !== "owner") {
        return res.status(403).json({ error: "Only the owner can change sharing settings." });
      }
      store.removeShare(req.params.id, req.params.userId);
      res.json({ ok: true });
    })
  );

  // ---------- file import ----------

  app.post(
    "/api/import",
    requireAuth,
    upload.single("file"),
    asyncHandler(async (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded." });
      }
      try {
        const { title, contentHtml } = importFileToDocument(req.file.originalname, req.file.buffer);
        const doc = store.createDocument({ title, contentHtml, ownerId: req.user.id });
        res.status(201).json({ document: doc });
      } catch (err) {
        if (err instanceof UnsupportedFileTypeError) {
          return res.status(400).json({ error: err.message });
        }
        throw err;
      }
    })
  );

  // ---------- fallback + error handling ----------

  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    res.sendFile(path.join(PUBLIC_DIR, "index.html"));
  });

  app.use((req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  // Centralized error handler: anything thrown/rejected in a route lands
  // here instead of leaking a stack trace to the client.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === "entity.too.large") {
      return res.status(413).json({ error: "Request body too large." });
    }
    console.error(err);
    res.status(500).json({ error: "Internal server error." });
  });

  return app;
}
