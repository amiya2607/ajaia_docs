# Walkthrough video script (3-5 minutes)

This is a talking-point outline for you to record yourself (Loom or similar) —
record in your own words rather than reading it verbatim; the bullets are here
so you don't have to improvise the structure under time pressure. Have the
live demo URL open in one tab and this repo open in an editor in another.

## 0:00-0:30 — What this is (main user flow, 30s)

- "This is Ajaia Docs, a lightweight Google-Docs-style collaborative editor I
  built for this exercise. Let me show the main flow first, then talk through
  what I prioritized and cut."
- Open the live demo link. Show the login screen: "No real auth here — three
  seeded demo accounts, which the brief explicitly allows."
- Sign in as Alice.

## 0:30-2:00 — End-to-end functionality (the bulk of the video)

- Point at the sidebar: "My Documents" vs "Shared with me," "+ New document,"
  the import button.
- Open the seeded "Welcome to Ajaia Docs" document. Show:
  - Rich text already in it (headings, bold, a list).
  - Rename the document inline (click the title, type, show the "Saving... /
    Saved" indicator).
  - Make an edit in the body — bold some text, add a bullet — and point out
    autosave.
- Click **Share**: show the modal, Bob already set as Editor, Carol as Viewer.
  Grant or change one of them live.
- Switch account (sign out, sign back in as Bob): show "Welcome to Ajaia
  Docs" now appears under "Shared with me," open it, make an edit as the
  editor-role account.
- Switch to Carol: open the same doc, show it's read-only for a viewer-role
  share (editor is disabled, no Share button).
- Back to Alice (or a fresh account): click "Import .txt / .md," pick a small
  `.md` file, show it lands as a new, already-formatted document. Mention
  plainly: "Only `.txt` and `.md` are supported — that's stated in the UI and
  the README; `.docx` was a deliberate cut, more on that in a second."
- Refresh the page: "Everything's still here after a refresh — this is backed
  by [the server's JSON file store / the hosted demo's localStorage,
  depending which you're showing]."

## 2:00-3:00 — What I deprioritized, and why

Say plainly, not apologetically — these were scope decisions, not things you
ran out of time for by accident:

- No real-time collaboration / live cursors — explicitly a stretch goal; would
  need a sync layer (CRDT/OT) that's a project on its own.
- No comments or suggestion mode — same reasoning.
- No full version history — only a last-updated timestamp; a real history
  would just be storing snapshots, cut for time rather than difficulty.
- `.docx` import — needs a real parser (mammoth.js or similar) for a benefit
  that didn't justify the time at this scope; `.txt`/`.md` cover the common
  case.
- Sharing has two roles (Viewer/Editor), not a fuller permission model —
  the brief frames "role-based permissions beyond basic access" as a stretch
  goal itself.

## 3:00-4:00 — Key implementation decisions

- Backend: Express + a small file-based JSON store, not SQLite/Postgres —
  explicitly allowed by the brief, zero setup friction for a reviewer, and
  the storage layer is written as a repository so swapping in a real database
  later is a contained change.
- Rich text via Quill rather than hand-rolling a `contenteditable` toolbar —
  reliability under time pressure; content is stored as sanitized HTML, not
  a proprietary format.
- **Why there are two copies of the UI:** explain the deployment constraint —
  show the live link works with zero setup, then say the Node app in the repo
  is the "real" backend with actual persistence and tests, runnable locally in
  under a minute. Mention this was a deliberate tradeoff, documented in
  `ARCHITECTURE.md`.
- Mention the automated tests: "9 tests covering access control, the
  owned/shared split, file-import sanitization, and validation — all passing,"
  maybe show `npm test` running in a terminal for a few seconds.

## 4:00-4:45 — How AI supported the workflow

- Used Claude end-to-end: scaffolding, writing the backend/frontend/tests,
  running things in a sandboxed shell, and a headless-browser check before
  calling it done.
- Give the one concrete example from `AI_WORKFLOW.md`: the CSS `[hidden]`
  bug that visual verification (not just code review) caught — the Share
  modal was showing on page load because of a CSS specificity issue, found by
  actually rendering the page, not by reading the code.
- One sentence on verification: automated tests plus manual `curl`-based
  end-to-end checks plus the visual check, not "I asked AI and trusted it."

## Close (last few seconds)

- "That's the core flow end to end — happy to go deeper into any part of the
  code." Stop recording.
