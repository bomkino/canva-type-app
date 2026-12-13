# Canva Type App: handover

*Read me first, every session and after every compaction. Keep it short and current: replace stale lines rather than adding below them. Point at files and commits by path rather than restating them. Write "verified" only against a check you ran in this session. Dates come from `date`. The files in this folder win over any chat summary.*

*Updated 13 Dec 2026. This repo is public: anything private about this project stays in the studio's private notes, never here.*

## The project

- pitch.dog's free, open-source Canva app for typography and deck work, writing back native, editable Canva text. Our code is CC0 1.0. What it does, the licences and the build rules: `AGENTS.md`.
- Still to ask Kay: private app or public listing, which Canva account owns it, the licence split, the name (`later.md`).
- Repo: `bomkino/canva-type-app` (public). `main` holds the app (PR #1 merged 13 Dec, merge 37901ed), the placeholder in `public/` and these notes. `README.md` is the full description. Start new work from `main`.
- Where it shows: https://canva-type-app.pages.dev (Cloudflare Pages project `canva-type-app`, deploys `main`, serves `public/`, no build command). On the drive: no home yet.
- Still needed for Preview: the app in the Canva Developer Portal and its `CANVA_APP_ID` (it goes in `.env`, never in git), and any Figma or Framer files.
- Learnings to read with this: Canva's SDK docs, https://www.canva.dev/docs/apps/.

## Where things stand

- Last landed: PR #1 (the app) and PR #2 (these notes), 13 Dec 2026.
- Branch `codex/canva-batch-tools` adds 23 editor commands, including exact text replacement and numbering, upgrades to all six tabs, local PDF proofs and a blind spot checker for the editor and offline PDF/PPTX files. Read `100x.md` for targets, offline results and what still needs Canva. No live Preview yet.
- The Pages site serves the placeholder, with noindex (checked 13 Dec).
- Now, next and blocked: in `tasks.md`, so they live in one place.

## Rules that must survive

- Public repo: nothing private, in files or commit messages. Licences and build rules: `AGENTS.md`.
- No approved renders yet.

## Verified

- 2026-12-13 Checker build. 118 Jest tests and four Python tests passed. Canva bundle 2.40 MB, standalone HTML 2.03 MB. Two reviewed actions cleared 200 planted issues in the 100-page simulated editor. Offline Chromium read two PDFs and a PPTX. See `100x.md` for measurements and unverified host behaviour.
- 2026-12-13 batch tools build. 101 Jest tests, four Python tests, clean TypeScript and lint, 2.38 MB bundle. Chromium exercised the panel with simulated SDK data. Selection matching took 0.25 ms for 1,000 picks among 2,000 boxes. All 120 render comparisons matched. See `100x.md`.

- 2026-12-09: GitHub reports the licence `CC0-1.0` (`gh api`). PR #1 is a draft, mergeable and clean before this fill (`gh pr view`).
- 2026-12-13: https://canva-type-app.pages.dev answers 200 with the placeholder, `noindex` in the page and the `X-Robots-Tag` header (curl).
- 2026-12-13: all 4 commits in the old private git bundle (b457c20, 6e5ee32, 584c8e2, d2879bd) are in this repo, now on `main`.
- 2026-12-13: fresh `npm ci`, `npm test` (57 passed), `npx tsc --noEmit` clean, `npm run build` made `dist/app.js` (2.3 MB).

## Only a person can check

- Every tab inside Canva on a copy of a deck; the invisible marks in PDF and PPTX export; speed on long decks.
- Kay: private app or public listing, and the name.

## Read next

`tasks.md` for what's in progress, `decisions.md` for why, `kay-words.md` for the studio's exact words, `later.md` for what's waiting for its moment.
