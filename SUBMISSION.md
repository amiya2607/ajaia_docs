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
| `VIDEO_SCRIPT.md` | Talking-point outline used to record the walkthrough video. |
| `walkthrough_video_url.txt` | The walkthrough video link. |
| `SUBMISSION.md` | This file. |

## Live product URL

**https://claude.ai/artifact/PsvwvxqSt6R7tkYGBEStQE**

Open it, pick any of the three seeded demo accounts (no password), and use it
directly — it's seeded with sample documents and sharing already set up. See
`README.md` for what to click to exercise the sharing flow specifically.

(This is a Claude Artifact — see `ARCHITECTURE.md` for why it was the chosen
deployment path. It must be shared as "Anyone with the link" for reviewers to
open it; if you hit an access prompt, let me know and I'll fix the sharing
setting.)

## Local setup (the full backend + tests)

```bash
npm install
npm start      # open http://localhost:3000
npm test       # 9 automated tests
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
