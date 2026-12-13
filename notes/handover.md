# Canva Type App: handover

*Read me first, every session and after every compaction. Keep it short and current: replace stale lines rather than adding below them. Point at files and commits by path rather than restating them. Write "verified" only against a check you ran in this session. Dates come from `date`. The files in this folder win over any chat summary.*

*Written 9 Dec 2026. This repo is public: anything private about this project stays in the studio's private notes, never here.*

## The project

- pitch.dog's free, open-source Canva app for typography and deck work, writing back native, editable Canva text. Our code is CC0 1.0. What it does, the licences and the build rules: `AGENTS.md`.
- Still to ask Kay: private app or public listing, which Canva account owns it, the licence split, the name (`later.md`).
- Repo: `bomkino/canva-type-app` (public). `main` holds `LICENSE` (CC0), a stub `README.md`, the placeholder in `public/` and these notes. All the app code is on `claude/project-thread-4dbf28` (head 584c8e2) in draft PR #1, "Canva type app: typography and deck tools"; its `README.md` is the full description.
- Where it shows: https://canva-type-app.pages.dev (Cloudflare Pages project `canva-type-app`, deploys `main`, serves `public/`, no build command). On the drive: no home yet.
- Not found: a Codex Cloud environment, the app in the Canva Developer Portal and its `CANVA_APP_ID` (it goes in `.env`, never in git), and any Figma or Framer files.
- Learnings to read with this: Canva's SDK docs, https://www.canva.dev/docs/apps/.

## Where things stand

- Last landed: this notes fill, 9 Dec 2026, on `main`, merged into the PR branch so PR #1 still shows only the app.
- The code is written and passes its unit tests (57 tests, `tsc` clean, per PR #1), but it has never run inside Canva.
- The Pages site serves the placeholder, with noindex (checked 13 Dec).
- Now, next and blocked: in `tasks.md`, so they live in one place.

## Rules that must survive

- Public repo: nothing private, in files or commit messages. Licences and build rules: `AGENTS.md`.
- No approved renders yet.

## Verified

- 2026-12-09: GitHub reports the licence `CC0-1.0` (`gh api`). PR #1 is a draft, mergeable and clean before this fill (`gh pr view`).
- 2026-12-13: https://canva-type-app.pages.dev answers 200 with the placeholder, `noindex` in the page and the `X-Robots-Tag` header (curl).
- 2026-12-13: all 4 commits in the old private git bundle (b457c20, 6e5ee32, 584c8e2, d2879bd) are in this repo, on the PR #1 branch.

## Only a person can check

- Every tab inside Canva on a copy of a deck; the invisible marks in PDF and PPTX export; speed on long decks.
- Kay: private app or public listing, and the name.

## Read next

`tasks.md` for what's in progress, `decisions.md` for why, `kay-words.md` for the studio's exact words, `later.md` for what's waiting for its moment.
