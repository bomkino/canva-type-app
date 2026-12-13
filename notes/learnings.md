# Canva Type App: learnings

*Log what you learn as you go, so the write-up at the end comes from evidence rather than memory. Keep what would save the next project five minutes or more, with its source; if nothing qualified today, say so. One or two lines each: the observation, then why (the incident that taught it), then two tags: where it applies (`general` or `[Project] only`) and its kind (`taste`, `technique`, `process` or `guardrail`). Write a look as a precedent tied to its subject, never as a rule. Improve a note rather than adding a second, and delete one that turns out wrong.*

- 2026-12-13 Test a standalone PDF reader in a disconnected browser. The first sample stalled with a module worker. An embedded classic worker and a timeout made success and failure observable. (general, technique)
- 2026-12-13 Check each proposed move against the original neighbours and all proposed destinations. Someone can uncheck the move that would have cleared a space. See `preflight.test.ts`. (general, guardrail)
- 2026-12-13 Count page reads as well as milliseconds. A single pass over each page can supply the handover, and a partial import needs a second pass only over the included slides. Recheck unchanged included slides too.
- 2026-12-13 The installed Tabs component calls onSelect after the active tab changes. Let it own the active ID. In narrow panels, labelled arrow buttons leave room for page numbers.
- 2026-12-13 A number input can fire on blur even when unchanged. A redundant update removed Apply between pointer down and click. Compare the value first. Reproduced in Chromium with the UI kit. (general, technique)
- 2026-12-13 Clamp the minimum wrap slot to the full box width. A narrow headline preview exposed 80 phantom rows when the minimum exceeded the entire box. Regression in `production.test.ts`. (Canva Type App only, guardrail)
