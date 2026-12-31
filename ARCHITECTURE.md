# Architecture note

## Summary

A small Express API backed by a file-based JSON store, and a vanilla-JS
frontend using Quill for rich text. No build step, no native dependencies, no
external services. The same feature set is also ported into one self-contained
HTML file (`artifact/index.html`) for a zero-setup hosted demo.

## Why this shape

**The brief asked for depth in a few areas, not coverage everywhere.** I spent
the available time on the parts a reviewer would actually poke at: does access
control really hold up when a non-owner tries to read or write a document;
does an imported file actually get sanitized; does the owned/shared split
stay correct as shares are granted and revoked. Those are covered by automated
tests (`tests/api.test.js`). I did not spend time on things explicitly listed
as stretch goals (real-time collaboration, comments, version history, granular
roles beyond viewer/editor, PDF export).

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

**File import: `.txt` / `.md` only, not `.docx`.** `.docx` is a zip of XML
with real structural complexity (styles, lists, nested formatting) — parsing
it properly needs a library like `mammoth.js` and meaningfully more edge-case
handling than the timebox justified for a "turn a file into a document"
feature. `.txt` and `.md` cover the common "I have some notes, make them a
document" case cleanly, and the limitation is stated plainly in the UI (the
file picker only accepts those extensions) and enforced server-side, not just
hoped for.

**Sharing: owner + viewer/editor, not a full permissions model.** Two levels
(can-view, can-edit) demonstrate real access-control logic — the stretch goal
list itself frames "role-based permissions beyond basic access" as an
extension, implying a simple model is the expected baseline.

## Deployment: why there are two copies of the UI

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
logic) so that reading one tells you how the other behaves.

## What I'd do with more time

- Swap the JSON file store for SQLite behind the same repository interface
  (the interface was deliberately shaped so this is a small change).
- Real-time presence/co-editing (the stretch goal) via a WebSocket diffing
  layer — meaningful extra complexity (operational transform or CRDT to avoid
  clobbering concurrent edits), which is exactly why it's out of scope here.
- A basic version history (store a snapshot on each save rather than only the
  latest `contentHtml`) — straightforward to add to the existing store, cut
  for time rather than difficulty.
- `.docx` import via `mammoth.js`.
