# AI workflow note

## Tools used

**Claude** (Anthropic's agentic coding environment), used end-to-end: scoping
the feature set from the brief, scaffolding the project, writing the backend,
frontend, and tests, running and debugging everything in a sandboxed shell,
visually checking the live demo in a headless browser emulator, and drafting
this documentation set.

## Update: building out the stretch goals

The brief listed real-time collaboration, comments, and version history as
stretch goals, to build only if time remained — plus `.docx` import, which had
been narrowed out of the core File Upload requirement for the same reason.
With time still available, all four were built in a second pass, each gated
behind the same bar as the first pass (tested, not just written):

- **Test-first for the risky one.** `.docx` import was the one genuinely new
  integration point (a third-party parser, `mammoth`, touching untrusted
  upload input). Rather than trust a found-online sample file, I generated a
  minimal, valid `.docx` from scratch (`tests/fixtures/sample.docx`, built with
  `jszip` in a throwaway script, then deleted — not part of the shipped app)
  so the test fixture's exact structure was known and auditable, verified its
  mammoth conversion manually before wiring it into the test suite, and added
  a second fixture (garbage bytes with a `.docx` extension) to confirm
  malformed input fails cleanly with a 400, not a crash.
- **A flakiness risk caught before it ever failed, not after.** The first draft
  of the version-history test assumed array order corresponded to edit order —
  which depends on `listVersions`' sort tie-breaking for two edits in quick
  succession, not something to rely on. Rewrote it to look up each returned
  version's full content and match on a property, not position, before running
  it rather than after it flaked.
- **A deliberate, named scope boundary for the live demo.** Porting the new
  features into the static `artifact/index.html` fallback raised the same
  question as the original build: what's honest to claim in a context that
  can't actually support it? Version history and comments ported cleanly
  (pure client-side logic). `.docx` import and live presence/cursors do not —
  they need a real backend and a second connected client — so rather than
  fake them or silently omit the buttons, the fallback's banner was rewritten
  to say so explicitly and point at the real deployment.
- **Re-verified the same way as the first pass, not a lighter check.** Full
  test suite (16/16, up from 9), a live `curl`-based smoke test of every new
  endpoint against a running server, and a fresh visual pass of the updated
  artifact in the headless-browser emulator (confirming the new Comments/
  History buttons and modals render correctly, with no layout regressions
  from the first pass's UI) before calling any of this done.

## Where it materially sped things up

- **Scaffolding the whole stack in one pass.** Going from "a lightweight
  Google-Docs-style editor" to a concrete file layout (Express routes, a
  storage repository, a seed module, a vanilla-JS frontend using Quill) and
  then actually writing all of it happened in one continuous session rather
  than a series of separate lookups and hand-typed boilerplate.
- **Writing the automated tests alongside the code, not after.** The test
  file (`tests/api.test.js`) was written immediately after the API routes,
  exercising the access-control matrix (owner / editor / viewer / no access)
  as a table of cases rather than a couple of happy-path checks. Having Claude
  draft a broad set of cases, then running them immediately, surfaced the
  right level of coverage faster than writing tests from scratch would have.
- **End-to-end smoke testing via real HTTP calls** (`curl` against a running
  dev server, then the actual test suite) rather than only reading the code
  back — catching behavior bugs, not just syntax errors.
- **A real bug caught by visual verification, not just code review.** The app
  was checked in Anthropic's own artifact-emulator (a headless-browser
  renderer) before calling it done. That check turned up a genuine CSS bug:
  the Share modal (`.modal-backdrop { display: flex; ... }`) was visible on
  page load instead of hidden, because an author CSS rule with `display: flex`
  silently overrides the browser's built-in `[hidden] { display: none }` rule
  at equal specificity. This is an easy mistake to make and an easy one to
  miss by reading the code, since the HTML correctly has the `hidden`
  attribute — it only shows up by actually rendering the page. It was fixed
  with a single global rule (`[hidden] { display: none !important; }`) in
  both the Node app's stylesheet and the artifact's inline styles, and
  reverified by re-rendering.

## What I changed or rejected from the first pass

- **`multer@1.x` → `multer@2.x`.** The first `npm install` surfaced a
  deprecation warning that `multer@1.x` has known vulnerabilities, patched in
  2.x. Pinned the dependency to `^2.0.0` and reinstalled rather than shipping
  a flagged dependency.
- **`node --test tests/` → `node --test tests/*.test.js`.** The directory
  form of the built-in test runner's CLI didn't resolve correctly in this
  Node version (it tried to `require()` the directory as a CJS module and
  failed) — this was caught immediately by actually running `npm test`
  rather than assuming the script worked, and fixed with an explicit glob.
- **The Node/Express + real backend vs. a single hosted copy.** The first
  design draft considered keeping the "live demo" and the "real app" as a
  single codebase sharing a network-capable storage client throughout (using
  the Claude Artifacts platform's own server-side `db` capability for the
  live demo, mirroring a real multi-device backend). That was deliberately
  scaled back to a simpler, self-contained localStorage-backed port for the
  hosted demo: the `db` capability requires the *viewer* to be signed in to
  Claude with edit-level permission on the page, which I could not fully
  verify end-to-end without a second real account in hand, and I didn't want
  a reviewer's first click to risk landing on a half-broken permission error.
  The actual backend engineering (the thing being evaluated) lives in the
  Node/Express app and its tests, which don't depend on any of that.
- **Redundant code removed on a second read**, e.g. a double call to the
  function that re-renders the document list after a save, and an
  unnecessary `Promise.all([...])` wrapping a single promise in the
  share-modal code — left over from an earlier draft, cleaned up for clarity
  rather than left in because it "still worked."

## How correctness, UX, and reliability were verified

1. **Automated tests** (`npm test`, 16 cases, up from 9) covering the
   access-control matrix, the owned/shared split, import conversion and
   sanitization for all three supported file types (confirming an uploaded
   file's `<script>` tags are escaped, not executed, and that a malformed
   `.docx` is rejected with 400 rather than crashing), version-history
   snapshot/preview/restore and its access control, comment creation and
   author/owner-only delete, presence visibility, and input validation
   (over-length titles).
2. **Manual end-to-end verification via `curl`** against a running dev
   server: login as two different seeded users in two separate cookie jars,
   create and edit a document, confirm a 403 before sharing and a 200 after,
   confirm a viewer-role share gets 403 on write, confirm file import for a
   valid `.md` and a rejected unsupported type, and — in the second pass —
   two content edits followed by a versions listing, a posted comment read
   back, and a presence heartbeat visible to one user but not itself.
3. **Visual verification of the actual rendered page** (not just the code)
   using a headless-browser-based artifact emulator: logging in, opening a
   seeded document, and opening the Share modal, confirming the layout,
   the owner/editor/viewer badges, and the seeded sharing state all render
   correctly — this is what caught the `[hidden]`/CSS bug mentioned above. In
   the second pass, the same check was re-run against the updated artifact
   after porting in version history and comments: the new History and
   Comments buttons and their modals (empty-state layout, textarea, close
   button) render cleanly, with no regressions to the existing layout.
4. **Syntax validation** of every JS file (`node --check`) and isolated unit
   verification of the artifact's embedded markdown-to-HTML converter against
   a sample containing headings, bold/italic, lists, and a deliberately
   malicious `<script>` tag, confirming it escapes rather than executes.

What this note doesn't cover: I did not have a second human tester click
through the app, and the live artifact demo's rich-text editor (Quill, loaded
from a CDN) could not be visually confirmed inside the sandboxed emulator used
for the check above, because that environment's network couldn't reach the
CDN — a limitation of the check tool itself, not the page (the CDN in
question is one Anthropic's own artifact platform explicitly supports). The
same Quill setup was exercised indirectly via the Node app's static-file
serving checks and is standard, widely-used library usage, but a full visual
pass of the rich-text toolbar in the live hosted demo is the one thing left
unverified by me directly. The same caveat applies to presence/live cursors
and the `quill-cursors` CDN dependency specifically: the logic was verified
via automated tests and manual `curl` checks of the presence endpoints, but
seeing two actual cursors move in two browser windows is something only a
human reviewer (or a real deployment) can confirm end-to-end.
