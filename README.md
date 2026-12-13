# canva-type-app

pitch.dog's Canva app. It does the typography and deck work Canva can't do by
itself, and it keeps Canva easy to use: big buttons, good defaults, and
native Canva text you can still edit.

Every tool follows a fixed rule. Nothing is guessed and no AI is involved:
the same input always gives the same result.

## What it does

| Tab | Tools |
|---|---|
| **Flow** | **Flow text**: better line breaks, no lonely last word, balanced rag. Text wraps around anything it overlaps (boxes, circles, cut-out people) on either side, both sides, above and below, or inside a shape. **Hanging quotes.** **Paragraph space.** **Drop caps** (2–4 lines). **Columns** (1–3, threaded). **Re-flow** page, range or deck. **Back to original text.** |
| **Fit** | **Fit headline** to its box in 1–4 even lines. **Pull quote** and **big number**. **Tidy the page**: stack, spread, snap to grid, lay out inside cards. **Index and tables**: tab leaders with dots for contents pages, number columns lined up, paste a CSV to place a table. |
| **Look** | **Style Sync**: finds the deck's text styles by size, so you change one and every use follows. **Rules**: curly quotes, dashes, names kept together, numbers kept with their units, style by pattern (GREP-lite). **Fonts**: register font files for measurement. |
| **Stand out** | Makes text readable on photos. The picture melts into a solid colour on the text's side, with controls for where the fade lands. The colour is sampled from the picture's edge, from the text, or picked by you. Includes a shade behind text, plus plain gradient backgrounds as an extra (OKLab/OKLCH, mesh, aurora, halo, grain). |
| **Deck** | **Colours**: named swatches. Change one and every exact use changes on every page; each swatch can have a night and a day version. **Deck details**: type `{title}`, `{version}`, `{date}`, `{footer}`, `{client}` or `{page} / {pages}` anywhere, fill them in once, then press Update. **Parent page**: push repeating items (logo, footer, page number) to a range of pages. The next push replaces the copies; a copy you moved by hand is left alone. |
| **Copy** | **Story view**: all the deck's words, slide by slide, in a strict format. **Copy In** checks every line and changes nothing unless the whole file matches. **Text Scramble**: invented words of the same shape, for sharing a layout without its words (use it on a copy). **Handover**: fonts, colours, all the copy, what changed since the last send, and PDF and PowerPoint export. |

**Old-style numbers.** Canva has no switch for these, so `tools/oldstyle.py`
makes a renamed copy of an OFL font whose plain digits are the old-style
ones. Upload that copy to Canva. Archivo, Montserrat and Open Sans have them.
Playfair Display already uses them by default.

## Blind spot checker

**From an export** · Run `npm ci` and `npm run build:checker`. Open `dist/Blind-spot-checker.html` in a current Chrome or Edge browser. Keep the single file to use offline. If building both tools, build the Canva app first.

1. Drop a PDF or PowerPoint file onto the checker, or press **Try a 100-page sample**. Files stay on the device. There is no sign-in, upload or source file rewrite.
2. Under **Checks**, paste one watch phrase per line. Matches ignore case. Set a minimum type size and, for PDFs, a margin in points. Zero disables a threshold.
3. Filter the findings. **Mark reviewed** moves to the next item. **Show reviewed** lets you reopen one. Changing checks resets review marks. **Save report** includes excerpts, so check it before sharing.
4. Copy the filtered page range into **Batch tools** only when export and deck numbering match. Partial exports and hidden slides can change the numbering.

| Source | What to review | Limits |
|---|---|---|
| PDF | Highlighted text, edge crossings, small type, draft markers, local links and annotations | Approximate text positions and sizes. Scans, images and outlines have no searchable text. |
| PPTX | Extracted text in slide order, hidden slides, speaker notes, comment attachments, click and hover links | Explicit run sizes only. No layout rendering, masters, charts or OCR. |
| Canva | Text including groups and locked boxes, stacked copies, intersections, margins, text swatches, colour ratios and potential covering layers | Box edges can intersect without visible letters touching. Ratios use solid colours against an unobstructed solid page background. |

Repeated page text can accompany different artwork. Link checks flag suspicious destinations without visiting them. A clear report still needs a visual check. The offline reader accepts files up to 150 MB and 2,500 pages, with an additional size limit on decompressed slide XML.

**Inside Canva** · Press **Check deck** to read all pages. Use **Checks and page range** to narrow the scan, supply watch phrases or set your own limits. Filter by issue and send the matching pages to **Batch tools**. This selects pages. Review which items each command affects.

For double spaces or inward margin moves, preview the edits, untick exceptions and apply once per rule. Only eligible plain text boxes can change. Locked, grouped, rotated, linked, tagged and mixed-style text stays out. Moves that would collide with other text or land under artwork are withheld. Apply rechecks target pages before a single sync, then the checker scans again. Limit of 10,000 edits per action.

## Batch tools

1. Search the 23 commands by name or browse by job. Pick text or pictures in Canva and press **Use Canva selection**. For shapes, or when the same text appears twice, press **Read page and pick by number**. Numbers follow layer order. Search the full text or enter `#12` to pick item 12.
2. Choose targets. **Select same** builds a list inside the app. Pick a compatible command to keep the filters. Use `2-12, 17`, `odd, !3` or `all, !1, !8-10`. Exclusions win.
3. Review the proposed items. Page previews update locally. For a range or deck press **Preview pages** once. Settings reuse that snapshot until you press **Refresh pages** or read a new source. **Apply** checks those targets again before one sync. A stale target cancels the write.
4. The picker shows 20 items at a time and review shows five. Use the arrows or enter a results page number to jump through long lists.
5. **Repeat on new selection** restores the last settings in the open panel for review. Saved presets are local to this browser and exclude pasted content, selected items and files.

| Job | Controls |
|---|---|
| Target | Select same by type, font, weight, size, colour, picture, bounds, rotation or opacity. Combine filters for an exact match. |
| Find and replace text | Start with **Read page** to search without a selection. Match exact text anywhere or as whole words. Case matters. Blank replacement deletes a match. Untick any box to skip it. The count includes repeated occurrences. |
| Number boxes | Use `Scene {n}`, start 1, step 2 and three digits for `Scene 001`, `Scene 003` and so on. Negative steps count down. Numbers follow page order, then top to bottom and left to right. |
| Reuse | Paste properties from the first pick. Find and replace style takes two samples, old then new. Replace font checks weights and italics. An optional map looks like `normal=medium, bold=heavy`. |
| Fill | Paste into boxes takes tab-separated cells in page order then top to bottom and left to right. Counts must match. **Continuous story** takes a line budget per box, leaves unused boxes alone and refuses overflow. |
| Edit | Split paragraphs, join text, swap positions, dimensions, text or styles. Paste everywhere skips the source page. |
| Arrange | Move by pixels, copy a gap, step and repeat, match width, resize from an anchor, align first baselines or remove exact stacked duplicates. |
| Typeset | Fit headlines to a line count and minimum size. Keep last words together by count and width. Justify. Enter case-sensitive hyphenation points like `ty-pog-ra-phy`. |
| Replace pictures | Pick one example per asset. Upload PNG or JPEG replacements to Canva. Assign an exact uploaded filename to each picked source. Uploads happen immediately and can remain if you cancel the edit. |

Find and replace leaves other styled text in place. A match crossing a style boundary, emptying a box, or touching linked text, fields or lists stops the run. Number boxes replaces the entire copy in each eligible box. Use Deck details for numbers that update with slide position.

Batch edits use top-level items on fixed layout pages. Ungroup first if needed. The limit is 10,000 changes per run. Load the corresponding font weight and style for measured edits. Use uniform, unthreaded text for copy and fitting. Text height follows Canva, so use top anchors for text width. Changing read-only dimensions requires replacing the item at its layer. Image replacement keeps the frame and flips. Check crops after replacement or copying. The SDK exposes neither original filenames nor crop transforms. Picture duplicates and destructive picture resizing are excluded.

In **Stand out**, open **Plain gradient backgrounds** to render the preview. Click it for the next variation. Reuse the same settings and variation number to get that image again.

## Working across slides

- **Flow and Fit** have controls for gutters, column height, cut-out threshold, hanging punctuation, headline limits, card padding and quote or number width. Raised, dropped and hanging caps can span several letters. Decimal tables take a point or comma. Put labels in column one and headings in row one.
- **Look** and **Re-flow** accept page ranges. Register each font file under its Canva family name, weight and style. Files stay in local storage. **Stand out** can save effects and use a manual offset and shade strength.
- **Deck colours** can stage exact 10% sRGB mixtures with black or white from one base change. Review the swatches before applying. Opacity stays separate. Day and night switching affects the whole deck.
- **Deck details** takes one custom field per line. Write `edition=Spring` and use `{edition}` in a box. Write `@appendix=8` and use `{appendix}` for the number of the page currently at position 8. Update after reordering. References and parent records rely on storage in the same browser. Chapter lines like `6=B-` restart numbering. Omitted pages do not count. Roman numerals and placing missing page numbers are optional.
- **Parent pages** can share targets. Move or detach an individual text copy before pushing again. Keep source layer order stable. Tags track a source page and slot. Graphics have no stable ID. A moved graphic may remain beside its replacement. Conflicting graphic matches stop the push.
- **Copy In** needs fresh headers with bracketed keys. Retain every labelled box on each included slide. You can omit entire slides. A changed or missing slide fails the check. Get fresh copy after applying. Columns, caps and inherited text stay in Canva. **Scramble** accepts exact exceptions and ranges. Use a duplicate and inspect it before sharing. It cannot redact pictures or speaker notes.

## Offline proof sheets

Use Python 3.10 or later. Export PDFs from Canva first.

```sh
python -m pip install -r tools/requirements.txt
python tools/proof.py current.pdf --before previous.pdf --out proof
python -m unittest discover -s tools
```

An empty directory receives a contact sheet and `pages.json`. With `--before`, it also receives a side-by-side comparison and, when applicable, `changed.pdf` with the original added or changed pages. Removed pages are listed separately. Comparison uses page position and 96 dpi by default. Reordering may flag several positions. Invisible text and metadata changes can be missed. Use `--columns` and `--dpi` to adjust the output. Files stay on this device.

See the [feasibility checks, target and host test plan](notes/100x.md).


## How it works

Canva gives apps no text layout engine. The app measures text itself, using
the real font files (13 OFL families bundled, subset to Latin; people can add
their own), then writes back native Canva text. Layout helpers use invisible marks. **Back to original text** removes these additions. Use Canva Undo for edits to words, styles or elements.

| Mark | Meaning |
|---|---|
| `ZWSP` + `\n` | a line break we added in place of one space (`ZWSP ZWSP \n`: added, replacing nothing) |
| `ZWSP` + no-break, figure, thin and hair spaces + `U+2060` | an indent we added |
| `U+2063` + 24 ZWNJ/ZWJ bits + `U+2063` | column and drop-cap thread tag. A 16-bit suffix on the cap stores opening indentation |
| `U+2060 U+2060` + 10 bits + `U+2060` | hanging-quote shift |
| `U+2063 U+2063` paragraph | paragraph space |
| `U+2062` … `U+2062` | tab leader run |
| `U+2060` + no-break space + `U+2060` | bound space in a protected ending |
| `U+2063` + `U+00AD` | a discretionary hyphen |
| `U+2064` + 4 bits or an encoded name + `U+2064` value `U+2064 U+2064` | a deck details field |
| `U+2061` + owner, optional detach bit and 8 slot bits + `U+2061` | a copy from the parent page |

Refresh layouts and fields with **Re-flow**, **Line up** or **Update**.

The engine (`src/engine`) is plain TypeScript with no Canva imports, and it
is tested with jest. The tests include randomised stress runs: 1,500 flowed
texts, 2,000 copy files, tab tables and field refreshes. `src/canva` is the
layer that talks to Canva; `src/intents/design_editor` is the panel.

## Limits

- No live reflow. You can't mix sizes inside one line. Inline styles can only change colour, weight, italics, underline and links.
- Apps can't lock elements. Locked elements and pages are skipped, and the app says so.
- Bulleted and numbered lists are left alone for now: Canva turns each line we set into its own bullet.
- If the app doesn't have a font's file, measuring is approximate and the app says so.
- Not yet proven inside Canva: how the invisible marks behave in PDF and PPTX export, and speed on very long decks.

## Run it

Use Node from `.nvmrc`. Local tests and builds run without a Canva account. Preview needs Developer Portal access.

1. `npm ci`
2. Create an app in the [Canva Developer Portal](https://www.canva.com/developers/apps) and put its ID in `.env` as `CANVA_APP_ID` (copy `.env.template`).
3. `npm start`, then press **Preview** in the Developer Portal.
4. `npm test` runs the local tests. Run `npx tsc --noEmit` for the type check. `npm run build` makes `dist/app.js`, which you can upload to the Developer Portal instead of running a dev server.

Try it on a copy of a deck first.

Run `npx tsx tools/benchmark.ts` and `npx tsx tools/selection_benchmark.ts` to measure local workloads. [Results and limits](notes/100x.md) include the baseline and comparison steps.

## Licences

| What | Licence |
|---|---|
| Our code: `src/engine`, `src/canva`, `src/intents/design_editor/app.tsx` and the checker, batch, scope and deck panels, `src/fonts/loader.ts`, `tools/` | **CC0 1.0**, public domain (`LICENSE`) |
| `src/scramble`: Text Scramble core, ported from pitch.dog's [Text Scramble](https://github.com/bomkino/text-scramble-design-plugins) | MIT (`src/scramble/LICENSE-MIT`) |
| Bundled font subsets in `src/fonts` | SIL Open Font License 1.1 (`src/fonts/OFL.txt`, `src/fonts/FONTS.md`) |
| Libraries embedded in the standalone checker | PDF.js (Apache 2.0) and fflate (MIT). Text included under **About and licences**. |
| Canva Apps SDK starter kit files: build config, `scripts/`, `utils/`, `styles/`, `declarations/`, `src/index.tsx`, `src/intents/design_editor/index.tsx`, `src/utils/` | Canva's starter kit licence (`LICENSE-CANVA.md`): use only to build apps for Canva |

Made by [pitch.dog](https://pitch.dog).
