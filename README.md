# Ajaia Docs

A lightweight, Google-Docs-inspired collaborative document editor, built for the Ajaia
product/engineering exercise.

- **Live demo (hosted, no setup required):** see `SUBMISSION.md` for the link.
  It runs entirely in your browser with seeded demo data (localStorage) — open it, pick
  a demo account, and click around. It is a faithful port of the same UI/UX as the app
  below, used because this environment had no credentials for an external host (see
  `ARCHITECTURE.md` for why).
- **Local setup (the "real" full-stack app, with a server and file-based persistence):**
  instructions below. This is what the automated tests run against.

## What this is

- Create, rename, and edit rich-text documents (bold / italic / underline / headings /
  bulleted & numbered lists), with autosave.
- Import a `.txt` or `.md` file as a new document (other formats are explicitly
  unsupported — see "File import" below).
- Share a document you own with another account as a **Viewer** (read-only) or
  **Editor** (can edit); your sidebar splits documents into "My Documents" vs.
  "Shared with me".
- Everything persists to disk and survives a server restart.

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

Only **`.txt`** and **`.md`** files can be imported, via the "Import .txt / .md" button
in the sidebar — this is stated in the UI (the file picker only accepts those
extensions) and enforced server-side (any other extension is rejected with a
clear error). Markdown is converted to the same rich-text HTML the editor
produces (headings, bold/italic, lists); plain text is wrapped into paragraphs.
`.docx` and other rich formats are intentionally out of scope for this exercise
(see `ARCHITECTURE.md`).

## Tests

```bash
npm test
```

Runs 9 automated tests (Node's built-in test runner + supertest) covering the
parts most likely to silently break: access control around sharing (owner vs.
editor vs. viewer vs. no access), the owned/shared split, file-import parsing
and sanitization (including that script tags in an imported `.txt` are escaped,
not executed), and basic input validation.

## Project layout

```
server/
  app.js         Express app + all API routes (auth, documents, sharing, import)
  store.js       File-based persistence layer (see ARCHITECTURE.md)
  importFile.js  .txt/.md -> sanitized HTML conversion
  seed.js        Seeded demo accounts + starter documents
  index.js       Boots the real server
public/
  index.html, styles.css, app.js   Vanilla-JS frontend (Quill for rich text)
tests/
  api.test.js    Automated tests
artifact/
  index.html     Self-contained port of the same UI for the hosted live demo
data/
  db.json        Created on first run; not checked in
```

## Known limitations (deliberate scope cuts)

See `ARCHITECTURE.md` for the reasoning. In short: no real-time collaboration
or live cursors, no comments/suggestion mode, no version history beyond a
single "last updated" timestamp, no `.docx` import, and sharing has exactly two
roles (Viewer / Editor) rather than a fuller permissions model.
