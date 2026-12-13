# Canva Type App: decisions

*One line per decision, newest first: the date, the decision, why, and who made it. Write it the moment it's made. A decision without its reason gets re-argued. For a decision that's hard to undo, add what it costs if it's wrong.*

- 2026-12-13 Keep export scans local and read-only so a deck can be checked before Developer Portal access. Limit in-editor fixes to reviewed spacing and position changes. Page ranges pass to Batch tools because each command needs its own item preview. (Implementation decision)
- 2026-12-13 The implementation reuses page snapshots for previews. Apply still checks fresh targets. Only independent find results can be unticked, since skipping a numbered box would shift later numbers.
- 2026-12-13 Batch tools work on explicit targets, with a fresh check on Apply. Select same lists targets inside the app because Canva exposes no general selection setter. PDF comparisons run locally because the SDK export request accepts a format only. See [100x.md](100x.md). (Implementation decision)
- 2026-12-13 Copy In requires fresh keyed headers. This breaks import of old files but prevents a page reorder sending edits to the wrong page. Keep the old file and transfer edits to a fresh export. (Implementation decision)
- 2026-12-09 The repo is public. `main` carries the studio's notes and the placeholder page; the app stays on draft PR #1 until it works inside Canva. (The coordinator)
- 2026-12-13 Merge PR #1 into `main` now, before the first test inside Canva, so work starts from `main`. (Kay: "First do the main thingie. You have my permission.")
- 2026-12-09 The licence is CC0 1.0 for our code; `src/scramble` keeps MIT, the font subsets OFL 1.1, and the Canva starter-kit files Canva's licence. Why: "This is open source too. CC0." The split follows each part's own licence; whether Kay is happy with it is still open (`later.md`). Hard to undo: anything released under CC0 stays free for anyone. (Kay; the split from the build thread)
- 2026-12-08 Build rules: every tool is a fixed rule with no AI; `src/engine` has no Canva imports; everything we add to Canva text is marked with invisible characters and can be undone; write those characters as `\uXXXX` escapes; run `npm test` and `npx tsc --noEmit` before every commit. Why: the same input must always give the same result, and the engine must stay testable. (The build thread)
- 2026-12-08 Every string is translatable. Why: Canva's review asks for it. (The build thread, commit 584c8e2)
