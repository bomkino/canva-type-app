# Working on canva-type-app

- Engine code (`src/engine`) has no Canva imports. Keep it that way, so it stays testable.
- Every tool is a fixed rule. No AI, no guessing; when unsure, stop and say why.
- Anything we add to Canva text must be marked (see the README) and undoable with Back to original text.
- Write invisible characters as `\uXXXX` escapes, never as literal characters (a literal U+2028 breaks TypeScript regexes).
- Run `npm test` and `npx tsc --noEmit` before every commit.
- Canva's SDK docs: https://www.canva.dev/docs/apps/ (types in `node_modules/@canva/*/index.d.ts`).
