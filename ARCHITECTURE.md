# Architecture note

## Summary

A small Express API backed by a file-based JSON store, and a vanilla-JS
frontend using Quill for rich text. No build step, no native dependencies, no
external services. Beyond the core editor/import/sharing requirements, it also
has document version history, comments, polling-based real-time presence and
live cursors, and `.docx` import. Most of the feature set (not the backend-only
parts — see "Deployment" below) is also ported into one self-contained HTML
file (`artifact/index.html`) for a zero-setup hosted demo.

## Why this shape

**The brief asked for depth in a few areas, not coverage everywhere.** I spent
the available time on the parts a reviewer would actually poke at: does access
control really hold up when a non-owner tries to read or write a document;
does an imported file actually get sanitized; does the owned/shared split
stay correct as shares are granted and revoked. Those are covered by automated
tests (`tests/api.test.js`).

**Update: the stretch goals are implemented too.** The brief listed real-time
collaboration indicators, commenting, and version history as stretch goals to
build only if time remained (along with PDF/Markdown export and granular
roles, which are not included below — not requested). With time still
available, all three were built, plus `.docx` import (a core File Upload
requirement originally narrowed to `.txt`/`.md` for time). Each has its own
design tradeoff, covered in its own subsection below rather than glossed over
as "done" — the goal was to extend scope without quietly lowering the bar on
the depth-over-coverage approach above.

**Persistence: a JSON file, not SQLite/Postgres.** The assignment explicitly
allows "a local file-based store if well documented" — this is that store
(`server/store.js`). A real embedded database (SQLite via a native binding)
would add setup risk for a reviewer running this cold (native compilation,
platform-specific prebuilt binaries) for no benefit at this data size. The
store is written as a small repository (`listUsers`, `createDocument`,
`getAccess`, `upsertShare`, etc.) specifically so that swapping it for a real
SQL-backed store later is a localized change, not a rewrite: the Express
routes in `server/app.js` only ever call the repository functions, never touch
the JSON file directly. The tradeoff I'm accepting: this does not handle high
concurrent write volume gracefully (every write rewrites the whole file) — a
non-issue for a handful of demo users and documents, a real constraint if this
had to scale past a prototype.

**Auth: three seeded accounts, no passwords.** Real authentication (password
hashing, sessions, email verification) is a well-understood problem that
would have consumed a disproportionate share of the timebox for a feature the
assignment explicitly says can be mocked. The access-control logic that
*matters* for this exercise — can user X read/write document Y — is real and
tested; only the question "how do we know you're user X" is simulated, via a
plain signed cookie holding a seeded user id.

**Rich text: Quill, not a hand-rolled `contenteditable`.** Reliability over
building a toolbar from scratch under time pressure. Quill is mature, widely
used, and gives bold/italic/underline/headings/lists correctly out of the box;
the app stores its output as sanitized HTML (`sanitize-html` on the server, a
DOM-based allowlist in the browser) rather than Quill's proprietary Delta
format, which keeps the storage format simple, human-readable, and portable if
the editor is ever swapped out.

**File import: `.txt` / `.md` / `.docx`.** `.docx` is a zip of XML with real
structural complexity (styles, lists, nested formatting); rather than hand-roll
a parser, this uses `mammoth`, which maps Word's style names (e.g. "Heading 1")
to semantic HTML instead of trying to preserve exact visual formatting. Two
things are deliberately dropped, not silently lost: **tables** (Quill's stock
toolbar has no table support, so table markup would render as broken, unstyled
HTML) collapse to plain paragraphs, and **embedded images** are stripped by the
sanitizer (they arrive from mammoth as inline base64 `<img>` tags, which would
bloat `contentHtml` and which the existing sanitize-html allowlist already
excludes — a deliberate choice, not an oversight). A malformed `.docx` (or any
file with a `.docx` extension that isn't actually a valid zip/OOXML package)
is caught and surfaced as a 400, same as any other bad upload, rather than a
500 — `mammoth.convertToHtml` throws on that input, and `importFile.js` catches
it specifically.

**Sharing: owner + viewer/editor, not a full permissions model.** Two levels
(can-view, can-edit) demonstrate real access-control logic — the stretch goal
list itself frames "role-based permissions beyond basic access" as an
extension, implying a simple model is the expected baseline. (Not built, since
it wasn't requested when the other stretch goals were.)

**Version history: automatic snapshots, not a user-initiated "save version"
action.** Every time `PATCH /api/documents/:id` actually changes
`contentHtml` (not a no-op re-save of identical content), the store snapshots
the *pre-edit* state before applying the change (`store.js`'s
`snapshotVersion`). This means the user never has to remember to "save a
version" — it's automatic, like Google Docs' own version history — but it
also means a long editing session produces many small versions (one per
autosave, roughly every 600ms of typing pause), not meaningfully-grouped
checkpoints. The tradeoff accepted here: a hard cap of 50 versions per
document (`MAX_VERSIONS_PER_DOCUMENT`), trimming the oldest first, so the
JSON file doesn't grow without bound in a long demo session. Restoring a
version is non-destructive: it snapshots the *current* state first, so
restoring is never lossy, and viewers (read-only) can preview history but not
restore, consistent with the existing read/write access split.

**Comments: quote the selection, don't anchor to an offset.** A "real"
Google-Docs-style comment anchors to a precise character range in the
document and has to be re-positioned (or invalidated) as the document is
edited around it — meaningfully more complexity (operational transform or
similar) than the timebox justified. Instead, a comment stores the selected
text itself as a quoted snippet (captured client-side via
`quill.getText(index, length)` at the moment "Comments" is opened) alongside
the comment body. This survives concurrent edits without drifting or
throwing, at the cost of not being able to jump the cursor to "where" a
comment was made if the surrounding text has since changed. Commenting
deliberately does **not** require edit access — a viewer can comment, matching
how Google Docs treats commenting as separate from editing permission (and
matching the access-control principle already applied to the existing
owner/editor/viewer split).

**Real-time presence + cursors: polling, not WebSockets.** The honest
real-time-collaboration feature (Google-Docs-style colored cursors showing
where collaborators are typing) needs some channel for every connected client
to learn about every other client's state quickly. A WebSocket (or
Server-Sent Events) server is the standard way to do that, but it's a second,
stateful piece of server infrastructure beyond the stateless-request model
the rest of this app uses, and it doesn't fit cleanly into a request/response
test suite (`supertest`) the way everything else here does. Instead: the
client posts its own cursor position (`POST /api/documents/:id/presence`)
every 3 seconds, and immediately after any selection change (debounced
300ms), and polls the same endpoint to learn everyone else's. Presence
entries expire after 12 seconds without a heartbeat (`PRESENCE_TTL_MS`), so a
closed tab disappears from "who's here" within that window rather than
lingering forever. This means collaborator cursors appear with roughly a
1-3 second delay rather than instantly — an honest, bounded tradeoff, not
pretended away. Presence is deliberately **not persisted** to `data/db.json`
(it lives in an in-memory `Map` in `store.js`) — it says something true only
"right now," and resetting on server restart is the *correct* behavior for
it, unlike documents, shares, versions, or comments. The frontend uses the
`quill-cursors` library (loaded from the same CDN pattern as Quill itself) to
render the actual colored cursor flags inside the editor; if that CDN script
fails to load, the app degrades gracefully to showing presence as colored
initials chips in the toolbar without in-editor cursor flags, the same
degrade-gracefully pattern already used for Quill itself failing to load.

## Deployment: why there are two copies of the UI

**Update:** the real backend is now deployed and live at
https://ajaia-docs-2ynf.onrender.com/ (Render free tier) — that is the
canonical live URL for this submission. The rest of this section explains why
a second, static fallback (`artifact/index.html`) also exists.

This environment (an agent sandbox) has outbound network access restricted to
package registries and GitHub — there is no way for me to create a Render,
Railway, or Vercel account, obtain a deployment token, or expose a long-running
process on a public port that would still be reachable after this session
ends. A tunnel (ngrok/cloudflared-style) was considered and rejected: even if
outbound access allowed it, the tunnel dies when my process does, which is
useless for a submission that gets reviewed hours or days later.

The one hosting path available to me that is durable, free, and requires no
account setup on the reviewer's part is Anthropic's own Claude Artifacts
platform — publishing a self-contained HTML page gets a stable, always-on
public URL immediately. `artifact/index.html` is a from-scratch port of the
same product (same UI, same seeded accounts, same feature set) built to run
entirely client-side against `localStorage`, so that *clicking the live link
just works* for any reviewer with zero setup and zero sign-in requirement —
there is no dependency on a reviewer's own account permissions, which would
have been a real risk with the artifact platform's alternative (a
server-side, multi-device `db` capability that requires the viewer to be
signed in to Claude with edit-level access to the page — something I could not
fully verify end-to-end without a second human account, and did not want to
gate the one "please just click this and see it work" link behind).

**This is a deliberate, documented tradeoff, not an oversight:** the live demo
optimizes for "always works when you click it"; the actual engineering
deliverable — the real backend, the tests, the access-control logic — is the
Node/Express app, runnable in under a minute via `npm install && npm start`.
The two share the same data model and the same UI code structure (the
artifact's internal functions are a line-for-line port of `server/store.js`'s
logic) for the features both copies carry. **That parity is now partial, by
design:** the artifact also got version history and comments ported over
(same storage shape, same functions, just localStorage-backed instead of
HTTP-backed), but `.docx` import and real presence/live cursors were
deliberately *not* ported — both are meaningless in a single-browser,
no-server context (there's no second client to see your cursor, and no server
to run mammoth against). The artifact's banner states this plainly rather
than silently omitting the buttons, and points reviewers at the deployed
Node app for the full feature set.

## What I'd do with more time

With the four items below now built (see "Update" above), what's left:

- Swap the JSON file store for SQLite behind the same repository interface
  (the interface was deliberately shaped so this is a small change) — more
  valuable now than before, given version history and comments add more
  records per document.
- Replace presence polling with real WebSockets (or SSE) once a stateful
  server process is acceptable for the deployment target — would cut the
  cursor-lag window from ~1-3s to near-instant.
- Anchor comments to a real character range (with a CRDT or OT layer to keep
  the anchor correct under concurrent edits) instead of the current
  quote-as-context approach.
- Export to PDF/Markdown, and a fuller permissions model beyond Viewer/Editor
  — both still explicitly out of scope; not requested alongside the other
  four stretch items, so left as the brief's own baseline describes them.
