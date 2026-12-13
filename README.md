# canva-type-app

pitch.dog's Canva app. It does the typography and deck work Canva can't do by
itself, and it keeps Canva easy to use: big buttons, good defaults, and
native Canva text you can still edit.

Every tool follows a fixed rule. Nothing is guessed and no AI is involved:
the same input always gives the same result.

## What it does

| Tab | Tools |
|---|---|
| **Flow** | **Flow text**: better line breaks, no lonely last word, balanced rag. Text wraps around anything it overlaps (boxes, circles, cut-out people) on either side, both sides, above and below, or inside a shape. **Hanging quotes.** **Paragraph space.** **Drop caps** (2–4 lines). **Columns** (1–3, threaded). **Re-flow** page or deck. **Back to original text.** |
| **Fit** | **Fit headline** to its box in 1–4 even lines. **Pull quote** and **big number**. **Tidy the page**: stack, spread, snap to grid, lay out inside cards. **Index and tables**: tab leaders with dots for contents pages, number columns lined up, paste a CSV to place a table. |
| **Look** | **Style Sync**: finds the deck's text styles by size, so you change one and every use follows. **Rules**: curly quotes, dashes, names kept together, numbers kept with their units, style by pattern (GREP-lite). **Fonts**: add a font file so measuring is exact. |
| **Stand out** | Makes text readable on photos. The picture melts into a solid colour on the text's side, and faces and cut-out subjects stay clear. The colour is sampled from the picture's edge, from the text, or picked by you. Includes a shade behind text, plus plain gradient backgrounds as an extra (OKLab/OKLCH, mesh, aurora, halo, grain). |
| **Deck** | **Colours**: named swatches. Change one and every exact use changes on every page; each swatch can have a night and a day version. **Deck details**: type `{title}`, `{version}`, `{date}`, `{footer}`, `{client}` or `{page} / {pages}` anywhere, fill them in once, then press Update. **Parent page**: push repeating items (logo, footer, page number) to a range of pages. The next push replaces the copies; a copy you moved by hand is left alone. |
| **Copy** | **Story view**: all the deck's words, slide by slide, in a strict format. **Copy In** checks every line and changes nothing unless the whole file matches. **Text Scramble**: invented words of the same shape, for sharing a layout without its words (use it on a copy). **Handover**: fonts, colours, all the copy, what changed since the last send, and PDF and PowerPoint export. |

**Old-style numbers.** Canva has no switch for these, so `tools/oldstyle.py`
makes a renamed copy of an OFL font whose plain digits are the old-style
ones. Upload that copy to Canva. Archivo, Montserrat and Open Sans have them.
Playfair Display already uses them by default.

## How it works

Canva gives apps no text layout engine. The app measures text itself, using
the real font files (13 OFL families bundled, subset to Latin; people can add
their own), then writes back native Canva text. Each change is marked with
invisible characters, so the app can always find and undo what it added:

| Mark | Meaning |
|---|---|
| `ZWSP` + `\n` | a line break we added in place of one space (`ZWSP ZWSP \n`: added, replacing nothing) |
| `ZWSP` + no-break, figure, thin and hair spaces + `U+2060` | an indent we added |
| `U+2063` + 24 ZWNJ/ZWJ bits + `U+2063` | column and drop-cap thread tag |
| `U+2060 U+2060` + 10 bits + `U+2060` | hanging-quote shift |
| `U+2063 U+2063` paragraph | paragraph space |
| `U+2062` … `U+2062` | tab leader run |
| `U+2064` + 4 bits + `U+2064` value `U+2064 U+2064` | a deck details field |
| `U+2061` + 8 bits + `U+2061` | a copy from the parent page |

Nothing updates live. After you change the words, press **Re-flow** (or Line
up, or Update).

The engine (`src/engine`) is plain TypeScript with no Canva imports, and it
is tested with jest. The tests include randomised stress runs: 1,500 flowed
texts, 2,000 copy files, tab tables and field refreshes. `src/canva` is the
layer that talks to Canva; `src/intents/design_editor` is the panel.

## Limits

These come from Canva, not from the app:

- No live reflow. You can't mix sizes inside one line. Inline styles can only change colour, weight, italics, underline and links.
- Apps can't lock elements. Locked elements and pages are skipped, and the app says so.
- Bulleted and numbered lists are left alone for now: Canva turns each line we set into its own bullet.
- If the app doesn't have a font's file, measuring is approximate and the app says so.
- Not yet proven inside Canva: how the invisible marks behave in PDF and PPTX export, and speed on very long decks.

## Run it

You need Node (version in `.nvmrc`) and a Canva account.

1. `npm ci`
2. Create an app in the [Canva Developer Portal](https://www.canva.com/developers/apps) and put its ID in `.env` as `CANVA_APP_ID` (copy `.env.template`).
3. `npm start`, then press **Preview** in the Developer Portal.
4. `npm test` runs the engine tests. `npm run build` makes `dist/app.js`, which you can upload to the Developer Portal instead of running a dev server.

Try it on a copy of a deck first.

## Licences

| What | Licence |
|---|---|
| Our code: `src/engine`, `src/canva`, `src/intents/design_editor/app.tsx` and `deck_tabs.tsx`, `src/fonts/loader.ts`, `tools/` | **CC0 1.0**, public domain (`LICENSE`) |
| `src/scramble`: Text Scramble core, ported from pitch.dog's [Text Scramble](https://github.com/bomkino/text-scramble-design-plugins) | MIT (`src/scramble/LICENSE-MIT`) |
| Bundled font subsets in `src/fonts` | SIL Open Font License 1.1 (`src/fonts/OFL.txt`, `src/fonts/FONTS.md`) |
| Canva Apps SDK starter kit files: build config, `scripts/`, `utils/`, `styles/`, `declarations/`, `src/index.tsx`, `src/intents/design_editor/index.tsx`, `src/utils/` | Canva's starter kit licence (`LICENSE-CANVA.md`): use only to build apps for Canva |

Made by [pitch.dog](https://pitch.dog).
