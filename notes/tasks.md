# Canva Type App: tasks

*The living task sheet and tracker. Read `handover.md` first. Keep one step in progress at a time, and update this as each step lands, not at the end. Every ask from Kay becomes a line here the moment it arrives, marked "(Kay, date)", so each one can be answered with its status. Commit and push at each milestone. Dates come from `date`.*

## Now

- [ ] Decide what the page is (the placeholder now serves with noindex: 200, checked 2026-12-13)

## Next

- [ ] Create the app in the Canva Developer Portal, then `npm ci`, `npm start` and press Preview. Test every tab on a copy of a deck.
- [ ] Check the open questions the README lists: how the invisible marks behave in PDF and PPTX export, speed on long decks, and a full Copy In round trip
- [ ] Once it works in Canva, decide private app or public listing.
- [ ] Free tools for Canva, open source under CC0 ("This is open source too. CC0." Kay, 2026-12-09)

- [ ] Check explicit discretionary hyphens on justified paragraphs in Canva, PDF and PPTX (Kay, 2026-12-10)

## Blocked

- The Developer Portal app: on Kay choosing which Canva account owns it, since 2026-12-09

## Done

- [x] Blind spot checker in the editor and offline for PDF and PPTX. Verified the simulated 100-page repair workflow. See [results](100x.md#blind-spot-checker-13-dec-2026) (Kay, 2026-12-13).

- [x] Second pass on polish, additions and performance. Added find and replace, numbering, searchable tools and repeatable gradients. See [measurements](100x.md#second-performance-pass-13-dec-2026) (Kay, 2026-12-13).
- [x] Feasibility, measurable goals, second review, batch tools, upgrades across the six tabs, offline PDF tools and font checks. See [100x.md](100x.md) for the evidence and host gates (Kay, 2026-12-13).
- [x] Added manual hyphenation points for exact words (Kay, 2026-12-10).

- [x] PR #1 merged into `main` (Kay, 2026-12-13)

- [x] App code written: 57 unit tests pass, `tsc` clean, every string translatable (PR #1, 2026-12-08)
- [x] Public repo with the CC0 `LICENSE`, placeholder page, studio notes (2026-12-09)

## Log

- 2026-12-13 05:08 Checked 100-page fixtures in Chromium. Real Canva Preview still needs Developer Portal access.

- 2026-12-13 02:27 Offline checks passed. 83 Jest and four Python tests. Developer Portal access will follow later.

- 2026-12-13 01:30 PR #1 merged on Kay's word; `npm ci` needed `legacy-peer-deps` (now in `.npmrc`).
- 2026-12-13 01:25 Audit: everything from the old private bundle is in this repo (all 4 of its commits are on the PR #1 branch). Added Kay's hyphenation wish from the studio's notes. The Pages placeholder now serves.

- 2026-12-09 16:05 Notes filled on `main` and merged into the PR #1 branch. The app hasn't run inside Canva yet.
