# Ajaia Docs

A lightweight, Google-Docs-inspired collaborative document editor, built for the Ajaia
product/engineering exercise.

- **Live demo (hosted, no setup required):** see `SUBMISSION.md` for the link — a real
  deployment of this Node/Express app (Render), with the full feature set below. A
  secondary, localStorage-backed static copy (`artifact/index.html`) also exists as a
  zero-setup fallback; see `ARCHITECTURE.md` for why, and for which features it doesn't
  carry (anything needing a real backend: `.docx` import and live presence/cursors).
- **Local setup (the same app, for running/testing it yourself):** instructions below.
  This is what the automated tests run against.

## What this is

- Create, rename, and edit rich-text documents (bold / italic / underline / headings /
  bulleted & numbered lists), with autosave.
- Import a `.txt`, `.md`, or `.docx` file as a new document (other formats are
  explicitly unsupported — see "File import" below).
- Share a document you own with another account as a **Viewer** (read-only) or
  **Editor** (can edit); your sidebar splits documents into "My Documents" vs.
  "Shared with me".
- **Comment on a document** — select text to quote it, or add a general comment.
  Commenting doesn't require edit access, so viewers can comment too. Comments can be
  resolved/reopened and deleted (by their author or the document owner).
- **Version history** — every saved change snapshots the prior state automatically.
  Browse past versions with timestamps, preview one, and restore it (restoring itself
  creates a version, so nothing is ever lost).
- **Real-time presence and live cursors** — open the same document as two different
  accounts (e.g. two browser windows) and see each other's colored cursor move, polling-
  based rather than WebSockets (see `ARCHITECTURE.md` for why, and what that trades off).
- Everything persists to disk and survives a server restart (except presence, which is
  intentionally ephemeral — see `ARCHITECTURE.md`).

## Quick start (local)

Requirements: Node.js 18+ (no database server, no native build step, no extra
accounts needed).

```bash
npm install
npm start
```

Then open **http://localhost:3000**. The server seeds three demo accounts and a
few sample documents the first time it runs (see "Demo accounts" below).

Other scripts:

```bash
npm run dev          # same as start, but restarts on file changes
npm test             # runs the automated test suite (see "Tests")
npm run seed:reset   # wipes data/db.json so the next start reseeds from scratch
```

## Demo accounts (mocked auth)

There is no password-based authentication. The assignment explicitly allows
"seeded accounts, mocked auth, or a lightweight login flow," so the login
screen is a one-click picker over three seeded accounts:

| Account | Email |
|---|---|
| Alice Chen | alice@ajaia.demo |
| Bob Martinez | bob@ajaia.demo |
| Carol Singh | carol@ajaia.demo |

To test the sharing flow: sign in as **Alice**, open "Welcome to Ajaia Docs" (already
shared with Bob as an editor and Carol as a viewer), or create a new document and
use the **Share** button to grant Bob/Carol access yourself. Sign out ("Switch
account") and sign back in as Bob or Carol to see it appear under "Shared with me,"
with editing disabled for the viewer account.

## File import

**`.txt`**, **`.md`**, and **`.docx`** files can be imported, via the "Import .txt / .md /
.docx" button in the sidebar — this is stated in the UI (the file picker only accepts
those extensions) and enforced server-side (any other extension is rejected with a clear
error). Markdown and `.docx` are both converted to the same rich-text HTML the editor
produces (headings, bold/italic, lists — `.docx` via `mammoth`, which maps Word's style
names to semantic HTML); plain text is wrapped into paragraphs. Two things are
deliberately dropped from `.docx` imports, not silently lost: **tables** collapse to
plain paragraphs (the editor's Quill instance has no table support) and **embedded
images** are stripped by the sanitizer (keeps imports lightweight, avoids
base64-inflated documents). Other rich formats remain out of scope.

## Tests

```bash
npm test
```

Runs 16 automated tests (Node's built-in test runner + supertest) covering the parts
most likely to silently break: access control around sharing (owner vs. editor vs.
viewer vs. no access), the owned/shared split, file-import parsing and sanitization for
all three supported types (including that script tags in an imported `.txt` are escaped,
not executed, and that an invalid `.docx` is rejected with 400 rather than crashing),
version-history snapshot/preview/restore and its access control, comment creation and
delete/resolve permissions, presence visibility, and basic input validation.

## Project layout

```
server/
  app.js         Express app + all API routes (auth, documents, sharing, import,
                 versions, comments, presence)
  store.js       File-based persistence layer (see ARCHITECTURE.md)
  importFile.js  .txt/.md/.docx -> sanitized HTML conversion
  seed.js        Seeded demo accounts + starter documents
  index.js       Boots the real server
public/
  index.html, styles.css, app.js   Vanilla-JS frontend (Quill + quill-cursors)
tests/
  api.test.js        Automated tests
  fixtures/sample.docx  A minimal, hand-built valid .docx used to test import
artifact/
  index.html     Self-contained port of the UI (editing/sharing/comments/history)
                 for the zero-setup hosted fallback demo
data/
  db.json        Created on first run; not checked in
```

## Known limitations (deliberate scope cuts)

See `ARCHITECTURE.md` for the reasoning behind each of these:

- Presence/live cursors are **polling-based** (every few seconds, plus on selection
  change), not WebSockets — collaborator cursors appear within ~1-3 seconds, not
  instantly.
- Comments **quote the selected text as context** rather than anchoring to an exact,
  drift-proof character offset.
- Version history keeps the **most recent 50 versions per document**, not unbounded
  history.
- `.docx` import drops **tables** (flattened to paragraphs) and **embedded images**.
- Sharing has exactly two roles (Viewer / Editor), not a fuller permissions model, and
  there's no PDF/Markdown export — both remain out of scope (not requested).
- The static `artifact/index.html` fallback has version history and comments, but not
  `.docx` import or real presence/cursors (both inherently need a live backend to
  coordinate more than one browser).
