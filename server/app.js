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
        const { title, contentHtml } = await importFileToDocument(req.file.originalname, req.file.buffer);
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

  // ---------- shared access-check helper for the routes below ----------
  // (The routes above predate this helper and were left as-is rather than
  // churned for a style-only refactor; this keeps the diff for the new
  // features focused.)

  function requireDocAccess(req, res, { minRole } = {}) {
    const access = store.getAccess(req.params.id, req.user.id);
    if (!access) {
      const exists = !!store.getDocument(req.params.id);
      res.status(exists ? 403 : 404).json({
        error: exists ? "You don't have access to this document." : "Document not found.",
      });
      return null;
    }
    if (minRole === "editor" && access === "viewer") {
      res.status(403).json({ error: "You have view-only access to this document." });
      return null;
    }
    if (minRole === "owner" && access !== "owner") {
      res.status(403).json({ error: "Only the owner can do this." });
      return null;
    }
    return access;
  }

  // ---------- version history ----------
  // A version is snapshotted automatically by the store on every real
  // content change (see store.js) -- there is no separate "save a version"
  // action for the user to remember to take.

  app.get(
    "/api/documents/:id/versions",
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!requireDocAccess(req, res)) return;
      res.json({ versions: store.listVersions(req.params.id) });
    })
  );

  app.get(
    "/api/documents/:id/versions/:versionId",
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!requireDocAccess(req, res)) return;
      const version = store.getVersion(req.params.id, req.params.versionId);
      if (!version) return res.status(404).json({ error: "Version not found." });
      res.json({ version });
    })
  );

  app.post(
    "/api/documents/:id/versions/:versionId/restore",
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!requireDocAccess(req, res, { minRole: "editor" })) return;
      const doc = store.restoreVersion(req.params.id, req.params.versionId);
      if (!doc) return res.status(404).json({ error: "Version not found." });
      res.json({ document: doc });
    })
  );

  // ---------- comments ----------
  // Commenting does not require edit access -- a viewer can comment, same
  // as Google Docs treats suggesting/commenting as separate from editing.

  app.get(
    "/api/documents/:id/comments",
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!requireDocAccess(req, res)) return;
      res.json({ comments: store.listComments(req.params.id) });
    })
  );

  app.post(
    "/api/documents/:id/comments",
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!requireDocAccess(req, res)) return;
      const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      if (!text) return res.status(400).json({ error: "Comment text is required." });
      if (text.length > 2000) {
        return res.status(400).json({ error: "Comment must be 2000 characters or fewer." });
      }
      const quote = typeof req.body?.quote === "string" ? req.body.quote.slice(0, 300) : "";
      const comment = store.addComment({ documentId: req.params.id, userId: req.user.id, text, quote });
      res.status(201).json({ comment: { ...comment, authorName: req.user.name } });
    })
  );

  app.patch(
    "/api/documents/:id/comments/:commentId",
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!requireDocAccess(req, res)) return;
      const resolved = !!req.body?.resolved;
      const comment = store.setCommentResolved(req.params.id, req.params.commentId, resolved);
      if (!comment) return res.status(404).json({ error: "Comment not found." });
      res.json({ comment });
    })
  );

  app.delete(
    "/api/documents/:id/comments/:commentId",
    requireAuth,
    asyncHandler(async (req, res) => {
      const access = requireDocAccess(req, res);
      if (!access) return;
      const comment = store.getComment(req.params.id, req.params.commentId);
      if (!comment) return res.status(404).json({ error: "Comment not found." });
      if (comment.userId !== req.user.id && access !== "owner") {
        return res
          .status(403)
          .json({ error: "Only the comment's author or the document owner can delete it." });
      }
      store.deleteComment(req.params.id, req.params.commentId);
      res.json({ ok: true });
    })
  );

  // ---------- presence (who has this document open right now) ----------
  // Polling-based, not WebSockets -- see ARCHITECTURE.md for why. The
  // frontend posts a heartbeat (with the caller's current cursor
  // position) every few seconds and on selection changes, and polls this
  // same endpoint back to render other users' presence/cursors.

  app.post(
    "/api/documents/:id/presence",
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!requireDocAccess(req, res)) return;
      const { index, length } = req.body || {};
      store.touchPresence(
        req.params.id,
        req.user.id,
        typeof index === "number" ? { index, length } : {}
      );
      res.json({ ok: true });
    })
  );

  app.get(
    "/api/documents/:id/presence",
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!requireDocAccess(req, res)) return;
      res.json({ users: store.listPresence(req.params.id, req.user.id) });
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
