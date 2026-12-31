# Submission contents

**Candidate:** Amiya Soni
**Exercise:** Ajaia lightweight collaborative document editor

## What's in this folder

| File/folder | What it is |
|---|---|
| `server/`, `public/`, `tests/`, `package.json` | Source code: the real Node/Express + file-store backend and vanilla-JS frontend. Run locally per `README.md`. |
| `artifact/index.html` | A self-contained, localStorage-backed port of the same UI, used for the zero-setup hosted live demo (see "Live product URL" below and `ARCHITECTURE.md` for why there are two copies). |
| `README.md` | Local setup and run instructions, demo accounts, feature overview. |
| `ARCHITECTURE.md` | The architecture note: what was prioritized, what was cut, and why. |
| `AI_WORKFLOW.md` | The AI-native workflow note: tools used, what materially sped things up, what was changed/rejected from the first AI-generated pass, how correctness was verified. |
| `walkthrough_video_url.txt` | The walkthrough video link. |
| `SUBMISSION.md` | This file. |

## Live product URL

**https://ajaia-docs-2ynf.onrender.com/**

This is the real Node/Express backend (not a static demo) — deployed on
Render's free tier. Open it, pick any of the three seeded demo accounts (no
password), and use it directly — it's seeded with sample documents and
sharing already set up. See `README.md` for what to click to exercise the
sharing flow specifically.

Note: Render's free tier spins down after inactivity, so the very first load
can take 30-50 seconds to wake up. A second load is instant.

Beyond the core editor/sharing/import requirements, this build also includes
document version history, comments, polling-based real-time presence with
live collaborator cursors, and `.docx` import — see `README.md` for how to use
each and `ARCHITECTURE.md` for the design tradeoffs behind them.

A secondary, zero-setup static fallback (same core UI plus version history and
comments, localStorage instead of a server) is also included at
`artifact/index.html` — see `ARCHITECTURE.md` for why it exists and which
features it doesn't carry (`.docx` import and live presence/cursors need a
real backend).

## GitHub repository

**https://github.com/amiya2607/ajaia_docs**

## Local setup (the full backend + tests)

```bash
npm install
npm start      # open http://localhost:3000
npm test       # 16 automated tests
```

Full details, demo-account credentials, and file-import notes are in
`README.md`.

## Seeded accounts for reviewing the sharing flow

No passwords — just click an account name on the login screen, in either the
live demo or the local app:

- **Alice Chen** (alice@ajaia.demo) — owns "Welcome to Ajaia Docs," shared
  with Bob (editor) and Carol (viewer).
- **Bob Martinez** (bob@ajaia.demo) — has editor access to Alice's doc; owns
  a private, unshared document of his own.
- **Carol Singh** (carol@ajaia.demo) — has viewer (read-only) access to
  Alice's doc; owns a private document of her own.

## Walkthrough video

**[FILL IN: Loom/YouTube link — see `walkthrough_video_url.txt`]**
